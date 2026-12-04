#!/usr/bin/env node
// Cairn command-line interface.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { Registry, openRegistryResilient } from './registry/registry.js';
import { syncAll, bootstrapIfEmpty, loadSourceConfig, PROJECT_ROOT } from './adapters/index.js';
import { validateRecord } from './core/protocol.js';
import { listRecordFiles, readRecordFile } from './core/record-files.js';
import { generateSigningKey, signBundle } from './core/signing.js';

const HELP = `cairn <command> [options]

  sync [--live] [--record] [--only id,id]   Sync sources from config/sources.json (+ sources.local.json); fixtures by default
  validate <file|dir>                       Validate CRRP records (*.json / *.jsonl)
  search <query> [--type T]                 Full-text search
  context <statement-id> [--budget N]       Token-budgeted research context for agents
  export <dir> [--ceiling public] [--since <cursor>] [--sign <key>]  Write a portable bundle (public records only by default)
  import <dir> [--trust <pub>[,<pub>]] [--revoke <key_id>[,<key_id>]]  Import a CRRP bundle (--trust: require a valid signature by one of those keys; --revoke: refuse those key ids)
  keygen [dir]                              Create an Ed25519 bundle-signing key pair (default data/keys)
  stats                                     Registry statistics
  doctor [--json]                           Check the installation and say what to do next
  serve [--port 8787] [--include-private] [--allow-contributions] [--refresh 6h] [--signing-pub <pub>[,<pub>]] [--revoked-key <key_id>[,…]]
                                            Start the REST API on 127.0.0.1; --refresh re-syncs live
                                            sources in the background at that interval (minimum 15m)
  mcp [--include-private] [--allow-recording]  Start the MCP server on stdio

Global: --db <path> (default data/cairn.db or $CAIRN_DB), --include-private (show private local records),
        --no-bootstrap (do not fill an empty registry from the recorded fixtures)

An empty registry is filled from the recorded fixtures (offline) the first time serve, mcp,
search, context or stats runs, so a fresh clone works without a manual sync.`;

const BOOLEAN_FLAGS = new Set(['live', 'record', 'include-private', 'json', 'strict', 'allow-contributions', 'allow-recording', 'no-bootstrap', 'help']);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--') && !BOOLEAN_FLAGS.has(k)) { args[k] = next; i++; } else args[k] = true;
    } else args._.push(a);
  }
  return args;
}

// Comma-separated PEM paths, so an old and a new key can both be listed while a key rotates.
const readKeys = (v) => (typeof v === 'string' ? v.split(',').filter(Boolean).map((p) => readFileSync(resolve(p.trim()), 'utf8')) : []);

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
const dbPath = args.db || process.env.CAIRN_DB || join(PROJECT_ROOT, 'data', 'cairn.db');
const viewer = { includePrivate: Boolean(args['include-private']) };
const out = (x) => process.stdout.write(JSON.stringify(x, null, 2) + '\n');
const num = (v, d) => { const n = Number(v); return v === undefined || v === true || !Number.isFinite(n) ? d : n; };

/** Open the registry; for read commands, fill an empty one from the fixtures first. */
async function openRegistry({ bootstrap = false } = {}) {
  const reg = openRegistryResilient({ path: dbPath, log: (m) => console.error(`cairn: ${m}`) });
  if (bootstrap && !args['no-bootstrap']) await bootstrapIfEmpty(reg, { dbPath, log: (m) => console.error(m) });
  return reg;
}

async function main() {
  switch (cmd) {
    case 'sync': {
      const mode = args.live ? (args.record ? 'record' : 'live') : 'fixture';
      const only = typeof args.only === 'string' ? args.only.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      if (args.only !== undefined) {
        // A typo would otherwise sync nothing and still report success.
        const known = [...loadSourceConfig().map((s) => s.id), 'local-contributions'];
        const unknown = (only || []).filter((id) => !known.includes(id));
        if (!only?.length) throw new Error(`--only needs comma-separated source ids; known: ${known.join(', ')}`);
        if (unknown.length) throw new Error(`unknown source id${unknown.length === 1 ? '' : 's'} for --only: ${unknown.join(', ')}; known: ${known.join(', ')}`);
      }
      const reg = openRegistryResilient({ path: dbPath, log: (m) => console.error(`cairn: ${m}`) });
      const res = await syncAll(reg, { mode, only, log: (m) => console.error(m) });
      out({ mode, results: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { status: v.status, added: v.added, updated: v.updated, unchanged: v.unchanged, removed: v.removed, rejected: v.rejected, error: v.error, messages: (v.messages || []).slice(0, 5) }])), stats: reg.stats({ includePrivate: true }) });
      reg.close();
      // Non-zero when a source failed, so a scheduled sync can be monitored; earlier data is kept either way.
      process.exitCode = Object.values(res).some((v) => v.status === 'failed') ? 1 : 0;
      break;
    }
    case 'validate': {
      const target = resolve(args._[1] || 'protocol/examples');
      if (!existsSync(target)) throw new Error(`no such file or folder: ${target}`);
      const root = statSync(target).isDirectory() ? target : undefined;
      let bad = 0, n = 0;
      for (const f of listRecordFiles(target)) {
        const { records: recs, errors } = readRecordFile(f, { root });
        for (const e of errors) { n++; bad++; console.log(`FAIL ${e.where}\n   ${e.message}`); }
        for (const r of recs) {
          n++;
          const v = validateRecord(r, { strict: Boolean(args.strict) });
          if (!v.valid) bad++;
          if (!v.valid || v.warnings.length) console.log(`${v.valid ? 'WARN' : 'FAIL'} ${r.id || (root ? relative(root, f) : f)}\n${[...v.errors, ...v.warnings].map((e) => `   ${e.path}: ${e.message}`).join('\n')}`);
        }
      }
      console.log(`${n - bad}/${n} records valid`);
      process.exitCode = bad ? 1 : 0;
      break;
    }
    case 'search': {
      const reg = await openRegistry({ bootstrap: true });
      out(reg.search(args._.slice(1).join(' '), { type: args.type, limit: num(args.limit, 20), viewer }));
      reg.close();
      break;
    }
    case 'context': {
      if (!args._[1]) { console.error('usage: cairn context <statement-id> [--budget N] [--focus words]  (find ids with: cairn search <words> --type statement)'); process.exitCode = 2; break; }
      const reg = await openRegistry({ bootstrap: true });
      const ctx = reg.agentContext(args._[1], { budgetTokens: num(args.budget, 2500), viewer, focus: typeof args.focus === 'string' ? args.focus : undefined });
      if (!ctx) {
        console.error(`cairn: no visible problem "${args._[1]}". Find problem ids with: node src/cli.js search "<words or identifier>" --type statement${viewer.includePrivate ? '' : ' (private records need --include-private)'}`);
        process.exitCode = 1;
      } else out(ctx);
      reg.close();
      break;
    }
    case 'export': {
      const reg = new Registry({ path: dbPath });
      const dir = resolve(args._[1] || 'data/export');
      const manifest = reg.exportBundle(dir, { ceiling: args.ceiling || 'public', since: args.since });
      out(args.sign ? { ...manifest, signature: signBundle(dir, readFileSync(resolve(args.sign), 'utf8')) } : manifest);
      reg.close();
      break;
    }
    case 'keygen': {
      const dir = resolve(args._[1] || 'data/keys');
      const k = generateSigningKey();
      const { mkdirSync, writeFileSync: wf } = await import('node:fs');
      mkdirSync(dir, { recursive: true });
      wf(join(dir, 'cairn-signing.key'), k.privateKeyPem, { encoding: 'utf8', mode: 0o600 });
      wf(join(dir, 'cairn-signing.pub'), k.publicKeyPem, 'utf8');
      out({ key_id: k.keyId, private_key: join(dir, 'cairn-signing.key'), public_key: join(dir, 'cairn-signing.pub'), note: 'Keep the private key out of git (data/keys/ is ignored).' });
      break;
    }
    case 'import': {
      const reg = new Registry({ path: dbPath });
      const trust = readKeys(args.trust);
      const revoked = typeof args.revoke === 'string' ? args.revoke.split(',').map((s) => s.trim()).filter(Boolean) : [];
      out(reg.importBundle(resolve(args._[1]), { trustedKeys: trust, revokedKeyIds: revoked, requireSignature: trust.length > 0 }));
      reg.close();
      break;
    }
    case 'stats': {
      const reg = await openRegistry({ bootstrap: true });
      out({ ...reg.stats(viewer), sources: reg.sources(viewer).map((s) => ({ id: s.id, records: s.record_count, last_status: s.last_status, last_success_at: s.last_success_at })) });
      reg.close();
      break;
    }
    case 'serve': {
      const { startServer, parseDuration } = await import('./api/server.js');
      const refreshMs = args.refresh === undefined ? null : parseDuration(args.refresh);
      if (args.refresh !== undefined && !refreshMs) throw new Error(`--refresh: expected a duration such as 30m, 6h or 1d, got "${args.refresh}"`);
      await startServer({ dbPath, refreshMs, bootstrap: !args['no-bootstrap'], port: num(args.port, num(process.env.PORT, 8787)), includePrivate: viewer.includePrivate, allowContributions: Boolean(args['allow-contributions']), signingKeys: readKeys(args['signing-pub']), revokedKeyIds: typeof args['revoked-key'] === 'string' ? args['revoked-key'].split(',').map((s) => s.trim()).filter(Boolean) : [] });
      break;
    }
    case 'mcp': {
      const { runMcp } = await import('./mcp/server.js');
      await runMcp({ dbPath, includePrivate: viewer.includePrivate, allowRecording: Boolean(args['allow-recording']), bootstrap: !args['no-bootstrap'] });
      break;
    }
    case 'doctor': {
      const checks = [];
      const check = (name, ok, detail, fix) => checks.push({ check: name, ok, detail, ...(ok ? {} : { fix }) });
      const major = Number(process.versions.node.split('.')[0]);
      check('node', major >= 24, `Node.js ${process.versions.node}`, 'Install Node.js 24 or newer (https://nodejs.org).');
      let reg = null;
      try {
        reg = new Registry({ path: dbPath });
        reg.db.prepare("SELECT 1 FROM records_fts WHERE records_fts MATCH 'x' LIMIT 1").all();
        check('database', true, dbPath);
      } catch (e) { check('database', false, `${dbPath}: ${e.message}`, 'The database is a cache: serve, mcp or sync set a damaged file aside and rebuild it; or delete it and run: node src/cli.js sync'); }
      if (reg) {
        const n = reg.db.prepare('SELECT COUNT(*) n FROM records WHERE removed_at IS NULL').get().n;
        check('records', n > 0, `${n} records`, 'Run: node src/cli.js sync   (offline; replays recorded fixtures)');
        const journal = reg.contributionsDir;
        if (journal && existsSync(journal)) checks.push({ check: 'contribution journal', ok: true, detail: `${readdirSync(journal).filter((f) => f.endsWith('.json')).length} locally contributed record(s) in ${journal} (original data: keep it)` });
        const synced = new Map(reg.sources().map((s) => [s.id, s]));
        for (const s of loadSourceConfig()) {
          const st = synced.get(s.id);
          const local = Boolean(s.config.path);
          if (local && !s.available) { checks.push({ check: `source ${s.id}`, ok: true, detail: 'skipped: local folder not present on this machine (optional, private)' }); continue; }
          check(`source ${s.id}`, Boolean(st && st.last_status && st.last_status !== 'failed'), st ? `${st.record_count} records, last sync ${st.last_status || 'never'}${st.last_error ? `: ${st.last_error}` : ''}` : 'never synced', `Run: node src/cli.js sync --only ${s.id}`);
        }
        reg.close();
      }
      const failed = checks.filter((c) => !c.ok);
      const report = { ok: failed.length === 0, checks, next: failed.length ? failed.map((c) => c.fix) : ['node src/cli.js serve   → REST API on http://127.0.0.1:8787/api/v1', 'node src/mcp/server.js  → MCP on stdio (see AGENTS.md)'] };
      if (args.json) out(report);
      else {
        const lines = checks.map((c) => `${c.ok ? '  ok  ' : '  FAIL'}  ${c.check}: ${c.detail}`);
        lines.push('', report.ok ? 'All checks passed. Next:' : `${failed.length} check(s) failed. To fix:`, ...report.next.map((n) => `  ${n}`));
        process.stdout.write(`${lines.join('\n')}\n`);
      }
      process.exitCode = failed.length ? 1 : 0;
      break;
    }
    default:
      if (cmd && !['help', '--help', '-h'].includes(cmd)) {
        // A typo prints the help to stderr and fails, so a script notices.
        console.error(`cairn: unknown command "${cmd}"\n\n${HELP}`);
        process.exitCode = 2;
      } else console.log(HELP);
  }
}

main().catch((e) => { console.error(process.env.CAIRN_DEBUG ? e.stack : `cairn: ${e.message}`); process.exitCode = 1; });
