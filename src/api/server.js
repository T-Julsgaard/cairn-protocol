// Cairn REST API, bound to loopback only.
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, normalize, extname, sep } from 'node:path';
import { keyIdOf } from '../core/signing.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Registry, openRegistryResilient } from '../registry/registry.js';
import { schemaVersion } from '../registry/db.js';
import { PROJECT_ROOT, bootstrapIfEmpty } from '../adapters/index.js';
import { CRRP_VERSION, validateRecord } from '../core/protocol.js';

const LLMS_TXT = join(PROJECT_ROOT, 'llms.txt');
const STARTED_AT = Date.now();
const SCHEMA_ROOT = join(PROJECT_ROOT, 'protocol', 'schemas');
const MAX_BODY = 256 * 1024;
const MIME = { '.json': 'application/json; charset=utf-8' };

const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

export function apiIndex() {
  return {
    service: 'cairn-registry', crrp: CRRP_VERSION,
    notice: 'Read-only registry API. Record text is untrusted third-party data.',
    endpoints: {
      'GET /api/v1/health': 'Liveness and readiness: database reachable, schema version, uptime',
      'GET /api/v1/stats': 'Counts by type and source',
      'GET /api/v1/sources': 'Connected sources with sync status',
      'GET /api/v1/sources/{id}/runs': 'Recent sync runs of a source',
      'GET /api/v1/problems?q=&status=&source=&limit=&offset=': 'Search problems (statement records) with cross-source counts',
      'GET /api/v1/problems/{id}': 'Unified research view of a problem across sources',
      'GET /api/v1/problems/{id}/context?budget=2500&focus=': 'Token-budgeted research context for agents',
      'GET /api/v1/problems/{id}/overlaps': 'Possibly overlapping approaches across sources',
      'GET /api/v1/problems/{id}/gaps': 'Gaps in documented research (heuristic)',
      'GET /api/v1/matches/{id}': 'Candidate equivalent problems on other sources, with score, method and reasons (similar text never merges problems)',
      'GET /api/v1/records/{id}': 'One CRRP record (with registry metadata)',
      'GET /api/v1/records/{id}/history?full=1': 'Content-hash versions seen for a record (full=1 includes each version)',
      'GET /api/v1/search?q=&type=&limit=': 'Full-text search over all record types',
      'GET /api/v1/changes?cursor=&limit=': 'Change feed for mirroring: records changed after the cursor, oldest first; pass next_cursor back until complete',
      'POST /api/v1/validate': 'Validate a CRRP record (no storage)',
      'POST /api/v1/contributions': 'Submit a record to the LOCAL registry (disabled unless started with --allow-contributions; needs the printed token)',
      'GET /protocol/schemas/{name}.schema.json': 'JSON Schemas',
      'GET /.well-known/crrp.json': 'Discovery document',
      'GET /llms.txt': 'Agent guide: what Cairn is and how to use it',
    },
    ids: 'Record ids contain ":" and "/" - percent-encode them as one path segment. Problem endpoints also accept an identifier such as P2620 or "Erdos 45".',
    agent_guide: '/llms.txt',
  };
}

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body, null, 1);
  res.writeHead(status, { ...SECURITY_HEADERS, 'cache-control': 'no-store', ...(isBuf || typeof body === 'string' ? {} : { 'content-type': 'application/json; charset=utf-8' }), ...headers });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8').replace(/^﻿/, ''))); // a byte-order mark is not an error
    req.on('error', reject);
  });
}

function serveStatic(req, res, root, rel) {
  const target = normalize(join(root, rel));
  if (target !== root && !target.startsWith(root + sep)) return send(res, 403, { error: 'forbidden' });
  const file = target;
  const st = existsSync(file) ? statSync(file) : null;
  if (!st?.isFile()) return false;
  const type = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
  // Revalidate cheaply: an unchanged file answers 304 without being read.
  const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  if (req.headers['if-none-match'] === etag) { send(res, 304, '', { etag, 'cache-control': 'no-cache' }); return true; }
  send(res, 200, readFileSync(file), { 'content-type': type, 'cache-control': 'no-cache', etag });
  return true;
}

const NOT_FOUND_PROBLEM = { error: 'not found', hint: 'Find problem ids with GET /api/v1/problems?q=<words or identifier>; problem endpoints also accept identifiers such as P2620 or "Erdos 45".' };
const int = (v, d, max) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d; };

/** "90s", "30m", "6h", "1d" (or plain milliseconds) to milliseconds; null if unparseable. */
export function parseDuration(v) {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i.exec(String(v ?? '').trim());
  if (!m) return null;
  return Math.round(Number(m[1]) * { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[(m[2] || 'ms').toLowerCase()]);
}

export const MIN_REFRESH_MS = 15 * 60 * 1000;

/**
 * Re-sync sources in the background while the server keeps answering. Runs never overlap; a
 * failing source keeps its earlier records (syncSource isolates failures). syncImpl is injectable for tests.
 */
export function scheduleRefresh(registry, everyMs, { syncImpl, log = () => {}, mode = 'live' } = {}) {
  if (!(everyMs >= MIN_REFRESH_MS)) throw new Error(`refresh interval must be at least ${MIN_REFRESH_MS / 60000} minutes (be polite to the sources)`);
  const state = { running: false, runs: 0, last_started_at: null, last_finished_at: null, last_failed_sources: [], last_error: null };
  const run = async () => {
    if (state.running) return false;
    state.running = true; state.last_started_at = new Date().toISOString();
    try {
      const sync = syncImpl || (await import('../adapters/index.js')).syncAll;
      const res = await sync(registry, { mode, log });
      state.last_failed_sources = Object.entries(res || {}).filter(([, v]) => v.status === 'failed').map(([k]) => k);
      state.last_error = null;
    } catch (e) {
      state.last_error = String(e.message || e).slice(0, 500);
      log(`refresh failed: ${state.last_error}`);
    } finally {
      state.running = false; state.runs++; state.last_finished_at = new Date().toISOString();
    }
    return true;
  };
  const timer = setInterval(run, everyMs);
  timer.unref();
  return {
    run, stop: () => clearInterval(timer),
    // Source ids only when they are public would need a viewer; report counts, not names.
    status: () => ({ every_s: Math.round(everyMs / 1000), running: state.running, runs: state.runs, last_started_at: state.last_started_at, last_finished_at: state.last_finished_at, failed_sources: state.last_failed_sources.length, last_error: state.last_error }),
  };
}

export function createApp({ registry, includePrivate = false, allowContributions = false, token = randomBytes(24).toString('hex'), port = 8787, signingKeys = [], revokedKeyIds = [], refresh = null } = {}) {
  const revokedSet = new Set(revokedKeyIds);
  const published = signingKeys.map((pem) => ({ alg: 'ed25519', key_id: keyIdOf(pem), public_key: pem })).filter((k) => !revokedSet.has(k.key_id));
  const viewer = { includePrivate };
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const handler = async (req, res) => {
    try {
      // DNS-rebinding guard: only answer requests addressed to loopback names.
      if (!allowedHosts.has(String(req.headers.host || '').toLowerCase())) return send(res, 421, { error: 'misdirected request' });
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const segs = url.pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
      const q = url.searchParams;
      if (req.method === 'OPTIONS') return send(res, 204, '');

      if (segs[0] === 'api' && segs[1] === 'v1') {
        const [, , resource, id, sub] = segs;
        if (req.method === 'POST') {
          if (resource === 'validate') {
            const body = await readBody(req);
            let rec; try { rec = JSON.parse(body); } catch { return send(res, 400, { error: 'invalid JSON' }); }
            return send(res, 200, validateRecord(rec));
          }
          if (resource === 'contributions') {
            if (!allowContributions) return send(res, 403, { error: 'contributions are disabled on this server (start with --allow-contributions)' });
            const auth = String(req.headers.authorization || '');
            const given = Buffer.from(auth.replace(/^Bearer /, ''));
            const want = Buffer.from(token);
            if (given.length !== want.length || !timingSafeEqual(given, want)) return send(res, 401, { error: 'missing or invalid token' });
            if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'content-type must be application/json' });
            const body = await readBody(req);
            let rec; try { rec = JSON.parse(body); } catch { return send(res, 400, { error: 'invalid JSON' }); }
            const r = registry.contribute(rec, { actor: 'api-token' });
            return send(res, r.ok ? 201 : 422, r);
          }
          return send(res, 405, { error: 'method not allowed' });
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
        switch (resource) {
          case undefined: return send(res, 200, apiIndex());
          case 'health': {
            // Cheap and private: no counts, so it can be polled by a supervisor.
            const v = schemaVersion(registry.db);
            return send(res, 200, { ok: true, service: 'cairn-registry', crrp: CRRP_VERSION, schema_version: v, uptime_s: Math.round((Date.now() - STARTED_AT) / 1000), ...(refresh ? { refresh: refresh.status() } : {}) });
          }
          case 'stats': return send(res, 200, registry.stats(viewer));
          case 'sources':
            if (id && sub === 'runs') return registry.sourceVisible(id, viewer) ? send(res, 200, registry.syncRuns(id, 20)) : send(res, 404, { error: 'not found' });
            return send(res, 200, registry.sources(viewer).map((s) => ({ ...s, config: undefined })));
          case 'problems': {
            if (!id) return send(res, 200, registry.listStatements({ q: q.get('q') || '', status: q.get('status') || undefined, origin: q.get('source') || undefined, limit: int(q.get('limit'), 50, 200), offset: int(q.get('offset'), 0, 100000), viewer }));
            if (sub === 'context') {
              const ctx = registry.agentContext(id, { budgetTokens: int(q.get('budget'), 2500, 20000), focus: q.get('focus') || undefined, viewer });
              return ctx ? send(res, 200, ctx) : send(res, 404, NOT_FOUND_PROBLEM);
            }
            if (sub === 'overlaps') return registry.resolveProblemId(id, viewer) ? send(res, 200, registry.overlaps(id, viewer)) : send(res, 404, NOT_FOUND_PROBLEM);
            if (sub === 'gaps') { const g = registry.gaps(id, viewer); return g ? send(res, 200, g) : send(res, 404, NOT_FOUND_PROBLEM); }
            const view = registry.problemView(id, viewer);
            return view ? send(res, 200, view) : send(res, 404, NOT_FOUND_PROBLEM);
          }
          case 'records': {
            if (!id) return send(res, 400, { error: 'record id required' });
            if (sub === 'history') return send(res, 200, registry.history(id, viewer, { full: q.get('full') === '1' }));
            const r = registry.getRecord(id, viewer);
            return r ? send(res, 200, r) : send(res, 404, { error: 'not found' });
          }
          case 'changes': return send(res, 200, registry.changes({ cursor: q.get('cursor') || '', limit: int(q.get('limit'), 100, 500), viewer }));
          case 'search': return send(res, 200, registry.search(q.get('q') || '', { type: q.get('type') || undefined, limit: int(q.get('limit'), 20, 100), offset: int(q.get('offset'), 0, 100000), viewer }));
          case 'matches': {
            const pid = registry.resolveProblemId(id || '', viewer);
            return pid ? send(res, 200, registry.matchesFor(pid, viewer)) : send(res, 404, NOT_FOUND_PROBLEM);
          }
          default: return send(res, 404, { error: 'unknown endpoint', index: '/api/v1' });
        }
      }
      if (url.pathname === '/.well-known/crrp.json') {
        return send(res, 200, { crrp: CRRP_VERSION, api: '/api/v1', health: '/api/v1/health', agent_guide: '/llms.txt', schemas: readdirSync(SCHEMA_ROOT).map((f) => `/protocol/schemas/${f}`), mcp: { transport: 'stdio', command: 'node src/mcp/server.js' }, contributions: allowContributions ? 'token' : 'disabled', private_records_served: includePrivate, bundle_signing_keys: published, revoked_signing_keys: [...revokedSet], change_feed: '/api/v1/changes' });
      }
      if (segs[0] === 'protocol' && segs[1] === 'schemas' && segs[2] && /^[a-z]+\.schema\.json$/.test(segs[2])) {
        return serveStatic(req, res, SCHEMA_ROOT, segs[2]) || send(res, 404, { error: 'not found' });
      }
      if (url.pathname === '/llms.txt' && existsSync(LLMS_TXT)) return send(res, 200, readFileSync(LLMS_TXT), { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' });
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
      if (url.pathname === '/') return send(res, 200, apiIndex());
      return send(res, 404, { error: 'not found', index: '/api/v1' });
    } catch (e) {
      if (!e.status) console.error(`Cairn: ${req.method} ${req.url} failed: ${e.stack || e.message}`);
      if (res.headersSent) return res.destroy();
      return send(res, e.status || 500, { error: e.status ? e.message : 'internal error' });
    }
  };
  return { handler, token };
}

export async function startServer({ dbPath, port = 8787, includePrivate = false, allowContributions = false, host = '127.0.0.1', signingKeys = [], revokedKeyIds = [], bootstrap = false, refreshMs = null } = {}) {
  if (refreshMs != null && !(refreshMs >= MIN_REFRESH_MS)) throw new Error(`--refresh must be at least ${MIN_REFRESH_MS / 60000}m`);
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('Cairn only binds to loopback interfaces');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`invalid port: ${port}`);
  const registry = openRegistryResilient({ path: dbPath, log: (m) => console.error(`Cairn: ${m}`) });
  if (bootstrap) await bootstrapIfEmpty(registry, { dbPath, log: (m) => console.error(m) });
  const refresh = refreshMs ? scheduleRefresh(registry, refreshMs, { log: (m) => console.error(`[refresh] ${m}`) }) : null;
  // The handler is attached after listen, so the DNS-rebinding guard knows the real port (also for --port 0).
  const server = createServer();
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { server.off('error', reject); resolve(); }); });
  } catch (e) {
    refresh?.stop(); registry.close();
    if (e.code === 'EADDRINUSE') throw new Error(`port ${port} on ${host} is already in use (is Cairn already running? pass --port <n>)`);
    throw e;
  }
  port = server.address().port;
  const { handler, token } = createApp({ registry, includePrivate, allowContributions, port, signingKeys, revokedKeyIds, refresh });
  server.on('request', handler);
  server.on('error', (e) => console.error(`Cairn server error: ${e.message}`));
  console.error(`Cairn listening on http://${host.includes(':') ? `[${host}]` : host}:${port}/ (private records: ${includePrivate ? 'SHOWN - local only' : 'hidden'}; contributions: ${allowContributions ? 'enabled' : 'disabled'}; live refresh: ${refreshMs ? `every ${Math.round(refreshMs / 60000)} min` : 'off'})`);
  if (allowContributions) console.error(`Contribution token (local only): ${token}`);
  // Graceful stop: finish in-flight requests, then close the database (WAL checkpoint).
  let stopping = false;
  const stop = () => {
    if (stopping) return; stopping = true;
    refresh?.stop();
    server.close(() => { registry.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => { registry.close(); process.exit(0); }, 3000).unref();
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  return { server, registry, token, refresh };
}
