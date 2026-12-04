// Read-only HTTP access for adapters, with fixture replay.
//
// Modes:
//   fixture (default) - read recorded responses from fixtures/<adapter>/; no network.
//   live              - GET over HTTPS from an allow-listed host only, with timeout
//                       and size cap; never sends credentials or cookies.
//   record            - live, and save the response as a fixture.
// Adapters are read-only by construction: this module only issues GET requests.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_ROOT = join(here, '..', '..', 'fixtures');
export const USER_AGENT = 'cairn-research-registry/0.1 (read-only research prototype; +local)';
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 5;
// Worth retrying: the request may succeed later. Everything else (4xx) fails at once.
const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Retry-After as milliseconds (seconds or an HTTP date); undefined when absent or unreadable, so backoff applies. */
export function retryAfterMs(header) {
  if (header == null || String(header).trim() === '') return undefined;
  const s = String(header).trim();
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const at = Date.parse(s);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

/** Read a response body, aborting as soon as it exceeds MAX_BYTES (never buffers an oversized body). */
async function readCapped(res, url, signal) {
  if (!res.body?.getReader) {
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error(`response too large from ${url}`);
    return text;
  }
  const reader = res.body.getReader();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); throw new Error(`response too large from ${url}`); }
      chunks.push(value);
    }
  } catch (e) {
    if (signal.aborted) throw Object.assign(new Error(`timeout while reading ${url}`), { transient: true });
    throw e;
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function fixturePath(adapter, name) {
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name.includes('..')) throw new Error(`unsafe fixture name: ${name}`);
  if (!/^[A-Za-z0-9._-]+$/.test(adapter)) throw new Error(`unsafe adapter name: ${adapter}`);
  return join(FIXTURE_ROOT, adapter, name);
}

export class HttpClient {
  constructor({ adapter, mode = 'fixture', allowHosts = [], minIntervalMs = 1000, timeoutMs = 30000, retries = 2, backoffMs = 2000, fetchImpl = globalThis.fetch } = {}) {
    this.adapter = adapter; this.mode = mode; this.allowHosts = new Set(allowHosts);
    this.minIntervalMs = minIntervalMs; this.timeoutMs = timeoutMs; this.fetchImpl = fetchImpl; this.last = 0;
    this.retries = retries; this.backoffMs = backoffMs;
    this.requests = [];
  }

  checkUrl(url) {
    const u = new URL(url);
    if (u.protocol !== 'https:') throw new Error(`refusing non-HTTPS URL: ${url}`);
    if (!this.allowHosts.has(u.hostname)) throw new Error(`host not allow-listed for adapter ${this.adapter}: ${u.hostname}`);
    if (u.username || u.password) throw new Error('refusing URL with credentials');
    return u;
  }

  async getText(url, fixtureName) {
    if (this.mode === 'fixture') {
      const p = fixturePath(this.adapter, fixtureName);
      if (!existsSync(p)) throw new Error(`fixture missing: ${this.adapter}/${fixtureName} (run with --live --record to capture it)`);
      this.requests.push({ url, fixture: fixtureName });
      return readFileSync(p, 'utf8');
    }
    const { text, status } = await this._fetchWithRetry(url);
    this.requests.push({ url, status, bytes: text.length });
    if (this.mode === 'record') {
      // Write to a temporary file and rename, so an interrupted run never leaves a truncated fixture.
      const p = fixturePath(this.adapter, fixtureName);
      mkdirSync(dirname(p), { recursive: true });
      const tmp = `${p}.${process.pid}.tmp`;
      writeFileSync(tmp, text, 'utf8');
      renameSync(tmp, p);
    }
    return text;
  }

  /** One logical GET: follows at most MAX_REDIRECTS allow-listed redirects and retries transient failures. */
  async _fetchWithRetry(url) {
    let lastErr;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        return await this._fetchOnce(url);
      } catch (e) {
        lastErr = e;
        if (!e.transient || attempt === this.retries) throw e;
        // Exponential backoff with jitter; a server's Retry-After wins, capped at one minute.
        const delay = Math.min(e.retryAfterMs ?? this.backoffMs * 2 ** attempt * (1 + Math.random() / 2), 60000);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    throw lastErr;
  }

  async _fetchOnce(startUrl) {
    let url = startUrl;
    for (let hop = 0; ; hop++) {
      this.checkUrl(url);
      const wait = this.last + this.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      // The timeout covers the whole exchange, body included: a stalled body cannot hang a sync.
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      try {
        let res;
        try {
          res = await this.fetchImpl(url, { method: 'GET', redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': USER_AGENT, accept: 'application/json, text/plain;q=0.9, */*;q=0.5' } });
        } catch (e) {
          throw Object.assign(new Error(`${ctl.signal.aborted ? `timeout after ${this.timeoutMs} ms` : `network error (${e.cause?.code || e.message})`} for ${url}`), { transient: true });
        }
        // Release the connection of any response whose body we will not read.
        const discard = () => res.body?.cancel?.().catch(() => {});
        if (res.status >= 300 && res.status < 400) {
          discard();
          const loc = res.headers.get('location');
          if (!loc) throw new Error(`redirect without location from ${url}`);
          if (hop >= MAX_REDIRECTS) throw new Error(`too many redirects from ${startUrl}`);
          url = new URL(loc, url).href; // checked against the allow-list at the top of the loop (SSRF guard)
          continue;
        }
        if (!res.ok) {
          discard();
          const err = new Error(`HTTP ${res.status} for ${url}`);
          if (TRANSIENT_STATUS.has(res.status)) {
            err.transient = true;
            err.retryAfterMs = retryAfterMs(res.headers.get('retry-after'));
          }
          throw err;
        }
        const len = Number(res.headers.get('content-length') || 0);
        if (len > MAX_BYTES) throw new Error(`response too large (${len} bytes) from ${url}`);
        const text = await readCapped(res, url, ctl.signal);
        return { text, status: res.status };
      } finally { clearTimeout(timer); }
    }
  }

  async getJson(url, fixtureName) {
    const text = await this.getText(url, fixtureName);
    try { return JSON.parse(text); } catch (e) { throw new Error(`invalid JSON from ${url}: ${e.message}`); }
  }
}

export function slugify(s, max = 80) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, max) || 'x';
}

export function clip(s, n) {
  if (s == null) return undefined;
  const t = String(s).replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
