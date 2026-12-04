// Zero-setup start, agent discovery (llms.txt, MCP overview/resources) and server robustness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp, startServer } from '../src/api/server.js';
import { makeHandler, PROTOCOL_VERSION } from '../src/mcp/server.js';
import { Registry } from '../src/registry/registry.js';
import { bootstrapIfEmpty, PROJECT_ROOT } from '../src/adapters/index.js';
import { freshRegistry, THEOREMDB, SAMPLE_LOCAL, ERDOS, FC } from './helpers.js';

const APN = 'crrp:theoremdb.org:apn-permutation-f256';

test('all source modules parse', async () => {
  const { execFileSync } = await import('node:child_process');
  const { readdirSync } = await import('node:fs');
  const files = [join(PROJECT_ROOT, 'src', 'cli.js'),
    ...['api', 'mcp', 'core', 'registry', 'adapters'].flatMap((d) => readdirSync(join(PROJECT_ROOT, 'src', d)).filter((f) => f.endsWith('.js')).map((f) => join(PROJECT_ROOT, 'src', d, f)))];
  for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
});

test('bootstrap fills an empty on-disk registry once, offline; in-memory databases are left alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cairn-boot-'));
  const cfg = join(dir, 'sources.json');
  writeFileSync(cfg, JSON.stringify({ sources: [{ id: 'cairn-examples', adapter: 'crrp-folder', name: 'examples', config: { path: 'protocol/examples' } }] }));
  const dbPath = join(dir, 'boot.db');
  const reg = new Registry({ path: dbPath });
  try {
    assert.equal(await bootstrapIfEmpty(reg, { dbPath, configPath: cfg }), true);
    assert.ok(reg.stats({}).records > 0);
    assert.equal(await bootstrapIfEmpty(reg, { dbPath, configPath: cfg }), false, 'runs only when empty');
    const mem = new Registry();
    assert.equal(await bootstrapIfEmpty(mem, { dbPath: ':memory:', configPath: cfg }), false);
    assert.equal(mem.stats({}).records, 0);
    mem.close();
  } finally { reg.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a local source file extends the shared source config and overrides entries with the same id', async () => {
  const { loadSourceConfig } = await import('../src/adapters/index.js');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-cfg-'));
  try {
    const shared = join(dir, 'sources.json');
    const local = join(dir, 'sources.local.json');
    writeFileSync(shared, JSON.stringify({ sources: [{ id: 'a', adapter: 'crrp-folder', name: 'A', config: {} }, { id: 'b', adapter: 'crrp-folder', name: 'B shared', config: {} }] }));
    assert.deepEqual(loadSourceConfig(shared, local).map((s) => s.id), ['a', 'b'], 'a missing local file is fine');
    writeFileSync(local, JSON.stringify({ sources: [{ id: 'b', adapter: 'crrp-folder', name: 'B local', config: {} }, { id: 'c', adapter: 'crrp-folder', name: 'C', default_visibility: 'private', config: {} }] }));
    const merged = loadSourceConfig(shared, local);
    assert.deepEqual(merged.map((s) => s.id), ['a', 'b', 'c']);
    assert.equal(merged.find((s) => s.id === 'b').name, 'B local');
    assert.deepEqual(loadSourceConfig(shared).map((s) => s.id), ['a', 'b'], 'a non-default config reads no local file');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('problem listing pages without summarizing every statement; totals and counts are unchanged', async () => {
  const reg = await freshRegistry([THEOREMDB, ERDOS, FC]);
  const all = reg.listStatements({ limit: 1000 });
  const page = reg.listStatements({ limit: 3, offset: 2 });
  assert.equal(page.total, all.total);
  assert.equal(page.results.length, 3);
  assert.deepEqual(page.results, all.results.slice(2, 5));
  assert.ok(all.results.some((r) => r.cluster_size > 1), 'clusters still computed');
});

async function withServer(opts, fn) {
  const reg = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  const port = 20000 + Math.floor(Math.random() * 2000);
  const { handler } = createApp({ registry: reg, port, ...opts });
  const server = createServer(handler);
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  try { await fn(`http://127.0.0.1:${port}`); } finally { server.close(); }
}

test('REST: health endpoint, llms.txt, discovery links, API index at the root and schema ETag revalidation', async () => {
  await withServer({}, async (base) => {
    const h = await fetch(`${base}/api/v1/health`);
    assert.equal(h.status, 200);
    const hb = await h.json();
    assert.equal(hb.ok, true);
    assert.ok(hb.schema_version >= 3);
    assert.ok(!('records' in hb), 'health discloses no counts');
    const llms = await fetch(`${base}/llms.txt`);
    assert.equal(llms.status, 200);
    assert.match(llms.headers.get('content-type'), /text\/plain/);
    assert.match(await llms.text(), /^# Cairn/);
    const wk = await (await fetch(`${base}/.well-known/crrp.json`)).json();
    assert.equal(wk.agent_guide, '/llms.txt');
    assert.equal(wk.health, '/api/v1/health');
    const root = await (await fetch(`${base}/`)).json();
    assert.ok(root.endpoints['GET /api/v1/health'], 'the root lists the API');
    const missing = await fetch(`${base}/index.html`);
    assert.equal(missing.status, 404);
    await missing.arrayBuffer();
    const first = await fetch(`${base}/protocol/schemas/statement.schema.json`);
    assert.equal(first.status, 200);
    const etag = first.headers.get('etag');
    assert.ok(etag);
    await first.arrayBuffer();
    const again = await fetch(`${base}/protocol/schemas/statement.schema.json`, { headers: { 'if-none-match': etag } });
    assert.equal(again.status, 304);
  });
});

test('server start: a port already in use gives a clear error and leaves the database closed', async () => {
  const blocker = createServer(() => {});
  const port = 22000 + Math.floor(Math.random() * 2000);
  await new Promise((r) => blocker.listen(port, '127.0.0.1', r));
  try {
    await assert.rejects(startServer({ dbPath: ':memory:', port }), /already in use/);
    await assert.rejects(startServer({ dbPath: ':memory:', port: 70000 }), /invalid port/);
    await assert.rejects(startServer({ dbPath: ':memory:', port, host: '0.0.0.0' }), /loopback/);
  } finally { blocker.close(); }
});

test('server start: --port 0 picks a free port and still answers (the Host guard uses the bound port)', async () => {
  const { server, registry } = await startServer({ dbPath: ':memory:', port: 0 });
  try {
    const { port } = server.address();
    assert.ok(port > 0);
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
    assert.equal(res.status, 200);
    // fetch() will not send a foreign Host header, so use node:http for the rebinding case.
    const status = await new Promise((resolve, reject) => request({ host: '127.0.0.1', port, path: '/api/v1/health', headers: { host: `attacker.example:${port}`, connection: 'close' } },
      (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject).end());
    assert.equal(status, 421, 'DNS-rebinding guard still applies');
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); registry.close(); }
});

test('MCP: version negotiation, read-only annotations, registry_overview and resources', async () => {
  const reg = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  const h = makeHandler(reg);
  assert.equal(h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }).result.protocolVersion, '2025-06-18');
  const init = h({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }).result;
  assert.equal(init.protocolVersion, PROTOCOL_VERSION, 'unknown version → newest supported');
  assert.ok(init.capabilities.resources);
  assert.match(init.instructions, /get_research_context/);
  const tools = h({ jsonrpc: '2.0', id: 3, method: 'tools/list' }).result.tools;
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true), 'all default tools are read-only');
  const ov = JSON.parse(h({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'registry_overview', arguments: {} } }).result.content[0].text).data;
  assert.ok(ov.sources.some((s) => s.id === 'theoremdb'));
  assert.ok(!ov.sources.some((s) => s.id === 'local-sample'), 'private source not disclosed');
  assert.ok(ov.totals.records > 0);
  const res = h({ jsonrpc: '2.0', id: 5, method: 'resources/list' }).result.resources;
  assert.ok(res.some((r) => r.uri === 'cairn://guide/llms.txt'));
  assert.ok(res.some((r) => r.uri.endsWith('process.schema.json')));
  const guide = h({ jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'cairn://guide/llms.txt' } }).result.contents[0];
  assert.match(guide.text, /find_problems/);
  assert.equal(h({ jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'file:///etc/passwd' } }).error.code, -32002);
  assert.equal(h({ jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'cairn://protocol/schemas/../../package.json' } }).error.code, -32002);
  // Malformed arguments do not crash a tool call.
  const bad = h({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'find_problems', arguments: 'APN' } }).result;
  assert.ok(bad.content);
  assert.ok(existsSync(join(PROJECT_ROOT, 'llms.txt')));
  const ctx = JSON.parse(h({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'get_research_context', arguments: { problem_id: APN, budget_tokens: 600 } } }).result.content[0].text).data;
  assert.equal(ctx.statement?.id ?? ctx.problem?.id ?? APN, APN);
});

test('HTTP client: retries transient failures, not permanent ones; bounded redirects, body timeout and size cap', async () => {
  const { HttpClient } = await import('../src/adapters/http.js');
  const mk = (fetchImpl, extra = {}) => new HttpClient({ adapter: 'x', mode: 'live', allowHosts: ['api.example.org'], minIntervalMs: 0, backoffMs: 1, fetchImpl, ...extra });
  let calls = 0;
  const flaky = mk(async () => (++calls < 3 ? new Response('busy', { status: 503, headers: { 'retry-after': '0' } }) : new Response('{"ok":true}', { status: 200 })));
  assert.deepEqual(await flaky.getJson('https://api.example.org/a', 'a.json'), { ok: true });
  assert.equal(calls, 3, 'two retries, then success');
  calls = 0;
  const netErr = mk(async () => { calls++; throw new TypeError('fetch failed'); });
  await assert.rejects(netErr.getText('https://api.example.org/a', 'a.json'), /network error/);
  assert.equal(calls, 3, 'network errors are retried');
  calls = 0;
  const gone = mk(async () => { calls++; return new Response('no', { status: 404 }); });
  await assert.rejects(gone.getText('https://api.example.org/a', 'a.json'), /HTTP 404/);
  assert.equal(calls, 1, '404 is not retried');
  const loop = mk(async (u) => new Response('', { status: 302, headers: { location: u + 'x' } }));
  await assert.rejects(loop.getText('https://api.example.org/a', 'a.json'), /too many redirects/);
  const stalled = mk(async (u, { signal }) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{')); signal.addEventListener('abort', () => c.error(new Error('aborted'))); } }), { status: 200 }), { timeoutMs: 50, retries: 0 });
  await assert.rejects(stalled.getText('https://api.example.org/a', 'a.json'), /timeout/);
  const chunk = new Uint8Array(1024 * 1024);
  const huge = mk(async () => { let n = 0; return new Response(new ReadableStream({ pull(c) { if (n++ > 30) c.close(); else c.enqueue(chunk); } }), { status: 200 }); });
  await assert.rejects(huge.getText('https://api.example.org/a', 'a.json'), /too large/);
});

test('re-indexing an updated record keeps exactly one full-text row; search sees new text only', async () => {
  const { statementRecord } = await import('./helpers.js');
  const reg = new Registry();
  const id = 'crrp:local.test:q1';
  reg.upsertSource({ id: 't', adapter: 'x', name: 't' });
  reg.ingest('t', [statementRecord(id, 'Zanzibar lattice question')]);
  reg.ingest('t', [statementRecord(id, 'Quokka lattice question')]);
  reg.ingest('t', [statementRecord(id, 'Quokka lattice question, revised')]);
  const n = (sql) => reg.db.prepare(sql).get().n;
  assert.equal(n('SELECT COUNT(*) n FROM records_fts'), 1);
  assert.equal(n('SELECT COUNT(*) n FROM fts_map'), 1);
  assert.equal(reg.search('Zanzibar').total, 0, 'old text is gone from the index');
  assert.equal(reg.search('Quokka').total, 1);
  reg.close();
});

test('an absent local folder is skipped quietly on a fresh registry, but reported once it had been synced', async () => {
  const { syncSource } = await import('../src/adapters/index.js');
  const { SAMPLE_LOCAL: local } = await import('./helpers.js');
  const reg = new Registry();
  const gone = { ...local, available: false };
  assert.equal((await syncSource(reg, gone)).status, 'skipped');
  assert.equal(reg.sources().length, 0, 'nothing recorded for a source that never existed here');
  assert.equal((await syncSource(reg, local)).status, 'ok');
  const r = await syncSource(reg, gone);
  assert.equal(r.status, 'failed', 'a folder that disappeared after syncing is a real problem');
  assert.ok(reg.stats({ includePrivate: true }).records > 0, 'earlier records are kept');
  reg.close();
});

test('search: identifiers first ("Erdos 45", "#45", P2620, record ids), exact numbers, any-word fallback, examples last', async () => {
  const { ftsQuery, identifierLookups } = await import('../src/registry/registry.js');
  assert.equal(ftsQuery('Erdos 45'), '"Erdos"* "45"', 'numbers match exactly, words as prefixes');
  assert.equal(ftsQuery('Is there an APN permutation', { any: true }), '"APN"* OR "permutation"*', 'stopwords dropped in any-word mode');
  assert.deepEqual(identifierLookups('APN dimension 8').values, [], 'a bare number in prose is not an Erdős number');
  assert.equal(identifierLookups('#8').values[0].value, '8');
  assert.ok(identifierLookups('arXiv:2401.01234v2').values.some((v) => v.scheme === 'arxiv' && v.value === '2401.01234'), 'arXiv prefix and version dropped');
  assert.ok(identifierLookups('https://doi.org/10.1000/XYZ').values.some((v) => v.scheme === 'doi' && v.value === '10.1000/xyz'), 'DOI link reduced to the DOI');
  const reg = await freshRegistry([THEOREMDB, ERDOS, FC]);
  const ids = (q) => reg.listStatements({ q, limit: 5 }).results.map((r) => r.id);
  for (const q of ['Erdos 45', 'Erdős problem #45', '#45', '45']) {
    assert.equal(ids(q)[0], 'crrp:erdosproblems.com:45', q);
    assert.ok(!ids(q).some((id) => /\.45\d/.test(id)), `${q}: no #45x prefix matches`);
  }
  assert.equal(ids('P2620')[0], APN);
  assert.equal(ids(APN)[0], APN, 'an exact record id finds the record');
  assert.ok(ids('Is there an APN permutation on the field with 256 elements, in dimension eight?').includes(APN), 'natural-language query still finds it');
  assert.equal(reg.search('P2620').results[0].id, APN);
});

test('agent context spends unused section shares on remaining records instead of wasting them', async () => {
  const { statementRecord } = await import('./helpers.js');
  const reg = new Registry();
  reg.upsertSource({ id: 't', adapter: 'x', name: 't' });
  const sid = 'crrp:local.test:p';
  const procs = Array.from({ length: 150 }, (_, i) => ({
    crrp: '0.1', type: 'process', id: `crrp:local.test:attempt/${i}`, title: `Attempt ${i} on the test problem`, process_kind: 'attempt', about: [sid],
    summary: `Tried variant ${i} of the construction with a bounded search over small parameters.`.repeat(2),
    outcome: i % 2 ? { status: 'failed', reason: `Variant ${i} admits no solution below the bound.` } : { status: 'active' },
    provenance: { origin: { platform: 'test' }, license: { spdx: 'CC0-1.0', redistribution: 'full' } }, visibility: { level: 'public' },
  }));
  reg.ingest('t', [statementRecord(sid, 'A test problem with many attempts and no evidence.'), ...procs]);
  for (const budget of [1200, 2500, 5000]) {
    const ctx = reg.agentContext(sid, { budgetTokens: budget });
    assert.ok(ctx.omitted_records > 0);
    assert.ok(ctx.estimated_tokens <= budget, `${budget}: within budget`);
    assert.ok(ctx.estimated_tokens >= budget * 0.8, `${budget}: uses the budget (${ctx.estimated_tokens})`);
  }
  reg.close();
});

test('JSON examples marked in the docs are valid CRRP records (docs cannot drift from the schemas)', async () => {
  const { readFileSync } = await import('node:fs');
  const { validateRecord } = await import('../src/core/protocol.js');
  let n = 0;
  for (const doc of ['docs/INTEGRATIONS.md', 'PROTOCOL.md', 'README.md', 'AGENTS.md']) {
    const text = readFileSync(join(PROJECT_ROOT, doc), 'utf8');
    for (const m of text.matchAll(/<!-- crrp-example -->\s*```json\n([\s\S]*?)```/g)) {
      const v = validateRecord(JSON.parse(m[1]));
      assert.ok(v.valid, `${doc}: ${JSON.stringify(v.errors)}`);
      n++;
    }
  }
  assert.ok(n >= 2, 'at least the two minimal records are checked');
});

test('background refresh: durations parse, a floor protects sources, runs never overlap, failures are reported in health', async () => {
  const { parseDuration, scheduleRefresh, MIN_REFRESH_MS } = await import('../src/api/server.js');
  assert.equal(parseDuration('6h'), 6 * 3600e3);
  assert.equal(parseDuration('30m'), 30 * 60e3);
  assert.equal(parseDuration('1d'), 864e5);
  assert.equal(parseDuration('soon'), null);
  const reg = new Registry();
  assert.throws(() => scheduleRefresh(reg, 60e3, { syncImpl: async () => ({}) }), /at least/);
  let release; let calls = 0;
  const syncImpl = async () => { calls++; await new Promise((r) => { release = r; }); return { a: { status: 'ok' }, b: { status: 'failed' } }; };
  const r = scheduleRefresh(reg, MIN_REFRESH_MS, { syncImpl });
  try {
    const first = r.run();
    assert.equal(await r.run(), false, 'a second run while one is in progress is skipped');
    assert.equal(r.status().running, true);
    release(); await first;
    assert.equal(calls, 1);
    const st = r.status();
    assert.equal(st.runs, 1);
    assert.equal(st.failed_sources, 1, 'counts only: names of (possibly private) sources are not disclosed');
    const crash = scheduleRefresh(reg, MIN_REFRESH_MS, { syncImpl: async () => { throw new Error('boom'); } });
    await crash.run();
    assert.equal(crash.status().last_error, 'boom', 'a crashing refresh is recorded, not thrown');
    crash.stop();
  } finally { r.stop(); reg.close(); }
});

test('local contributions survive deleting the database: journaled as files and restored by the next sync', async () => {
  const { syncAll } = await import('../src/adapters/index.js');
  const { readdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-journal-'));
  const cfg = join(dir, 'sources.json');
  writeFileSync(cfg, JSON.stringify({ sources: [{ id: 'cairn-examples', adapter: 'crrp-folder', name: 'examples', config: { path: 'protocol/examples' } }] }));
  const dbPath = join(dir, 'reg.db');
  const rec = { crrp: '0.1', type: 'process', id: 'crrp:local.agent:attempt/journal-test', title: 'Dead end kept across rebuilds', process_kind: 'attempt',
    about: ['crrp:example.org:statement/apn-permutation-dim-8'], summary: 'Tried it.', outcome: { status: 'failed', reason: 'Did not work.' },
    provenance: { origin: { platform: 'test' }, license: { spdx: 'NOASSERTION', redistribution: 'none' } }, visibility: { level: 'private' } };
  try {
    let reg = new Registry({ path: dbPath });
    await syncAll(reg, { configPath: cfg });
    assert.equal(reg.contribute(rec).ok, true);
    assert.equal(readdirSync(join(dir, 'contributions')).filter((f) => f.endsWith('.json')).length, 1, 'journaled as one file');
    await syncAll(reg, { configPath: cfg });
    assert.ok(reg.getRecord(rec.id, { includePrivate: true }) && !reg.getRecord(rec.id, { includePrivate: true })._registry.stale, 'a re-sync keeps it');
    reg.close();
    for (const ext of ['', '-wal', '-shm']) rmSync(dbPath + ext, { force: true });
    reg = new Registry({ path: dbPath });
    assert.equal(reg.getRecord(rec.id, { includePrivate: true }), null, 'gone with the database');
    await bootstrapIfEmpty(reg, { dbPath, configPath: cfg });
    const back = reg.getRecord(rec.id, { includePrivate: true });
    assert.ok(back, 'restored from the journal');
    assert.equal(back.visibility.level, 'private', 'still private');
    assert.equal(reg.getRecord(rec.id, {}), null, 'and hidden from public viewers');
    reg.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('contributions stored before journaling existed are written to the journal when the database opens', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-journal-old-'));
  const dbPath = join(dir, 'reg.db');
  try {
    let reg = new Registry({ path: dbPath, contributionsDir: null });
    const rec = { crrp: '0.1', type: 'statement', id: 'crrp:local.me:old', title: 'Old', statement_kind: 'question', statement: { text: 'Old?' }, provenance: { origin: { platform: 'me' }, license: { spdx: 'CC0-1.0' } }, visibility: { level: 'private' } };
    assert.equal(reg.contribute(rec).ok, true);
    reg.close();
    reg = new Registry({ path: dbPath });
    assert.equal(readdirSync(join(dir, 'contributions')).length, 1);
    reg.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('problem tools accept an identifier instead of a record id, and say what they resolved', async () => {
  const reg = await freshRegistry([THEOREMDB, ERDOS, FC]);
  const ctx = reg.agentContext('P2620', { budgetTokens: 800 });
  assert.equal(ctx.problem.id, APN);
  assert.equal(ctx.problem.resolved_from, 'P2620');
  assert.equal(reg.agentContext(APN, { budgetTokens: 800 }).problem.resolved_from, undefined);
  assert.equal(reg.problemView('Erdos 45').statement.id, 'crrp:erdosproblems.com:45');
  assert.ok(reg.gaps('#45'));
  assert.equal(reg.agentContext('no such problem', { budgetTokens: 800 }), null);
  const h = makeHandler(reg);
  const eq = JSON.parse(h({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'find_equivalent_problems', arguments: { problem_id: 'Erdos 45' } } }).result.content[0].text).data;
  assert.ok(eq.some((m) => m.id === 'crrp:formal-conjectures:ErdosProblems.45'));
});

test('several processes opening, migrating and writing one database at the same time all succeed', async () => {
  const { spawn } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-conc-'));
  const dbPath = join(dir, 'shared.db');
  const script = `
    import { Registry } from ${JSON.stringify(new URL('../src/registry/registry.js', import.meta.url).href)};
    const [dbPath, n] = process.argv.slice(1);
    const reg = new Registry({ path: dbPath });
    const src = 'src' + n;
    reg.upsertSource({ id: src, adapter: 'x', name: src });
    for (let batch = 0; batch < 5; batch++) {
      const recs = Array.from({ length: 40 }, (_, i) => ({ crrp: '0.1', type: 'statement', id: 'crrp:local.p' + n + ':s' + batch + '-' + i, title: 'Statement ' + i,
        statement_kind: 'question', statement: { text: 'Question ' + n + ' ' + batch + ' ' + i + '?' },
        provenance: { origin: { platform: 'p' }, license: { spdx: 'CC0-1.0', redistribution: 'full' } }, visibility: { level: 'public' } }));
      const r = reg.ingest(src, recs);
      if (r.status !== 'ok') { console.error(JSON.stringify(r.messages)); process.exit(2); }
    }
    reg.close();`;
  try {
    const runs = Array.from({ length: 4 }, (_, n) => new Promise((resolve) => {
      const p = spawn(process.execPath, ['--input-type=module', '-e', script, dbPath, String(n)], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = ''; p.stderr.on('data', (d) => { err += d; });
      p.on('close', (code) => resolve({ code, err: err.split('\n').filter((l) => !/Experimental|trace-warnings/.test(l)).join('\n') }));
    }));
    for (const r of await Promise.all(runs)) assert.equal(r.code, 0, r.err);
    const reg = new Registry({ path: dbPath });
    assert.equal(reg.stats({}).records, 4 * 5 * 40);
    reg.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('HTTP client backs off when a 503 has no Retry-After, and reads Retry-After in seconds or as a date', async () => {
  const { HttpClient, retryAfterMs } = await import('../src/adapters/http.js');
  assert.equal(retryAfterMs(null), undefined, 'absent header: use backoff, not zero');
  assert.equal(retryAfterMs(''), undefined);
  assert.equal(retryAfterMs('7'), 7000);
  assert.equal(retryAfterMs('soon'), undefined);
  const inTwo = new Date(Date.now() + 2000).toUTCString();
  assert.ok(retryAfterMs(inTwo) > 0 && retryAfterMs(inTwo) <= 2000);
  const times = [];
  const c = new HttpClient({ adapter: 'x', mode: 'live', allowHosts: ['api.example.org'], minIntervalMs: 0, backoffMs: 40, retries: 1,
    fetchImpl: async () => { times.push(Date.now()); return new Response('busy', { status: 503 }); } });
  await assert.rejects(c.getText('https://api.example.org/a', 'a.json'), /HTTP 503/);
  assert.equal(times.length, 2);
  assert.ok(times[1] - times[0] >= 35, `waited ${times[1] - times[0]} ms before retrying`);
});

test('doctor: readable checklist by default, JSON with --json, exit 1 with the fix when a check fails', async () => {
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-doctor-'));
  try {
    // An empty database: the "records" check fails and the fix (sync) is printed.
    const run = (...extra) => spawnSync(process.execPath, [join(PROJECT_ROOT, 'src', 'cli.js'), 'doctor', '--db', join(dir, 'empty.db'), ...extra], { encoding: 'utf8' });
    const text = run();
    assert.equal(text.status, 1);
    assert.match(text.stdout, /FAIL\s+records: 0 records/);
    assert.match(text.stdout, /To fix:\n\s+Run: node src\/cli\.js sync/);
    const json = JSON.parse(run('--json').stdout);
    assert.equal(json.ok, false);
    assert.ok(json.checks.some((c) => c.check === 'node' && c.ok));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('record files: a byte-order mark and CRLF are accepted, a bad JSONL line costs only that line, manifests and dot-folders are skipped', async () => {
  const { listRecordFiles, readRecordFile } = await import('../src/core/record-files.js');
  const { readFileSync, mkdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-files-'));
  try {
    const example = readFileSync(join(PROJECT_ROOT, 'protocol', 'examples', 'statement-apn8.json'), 'utf8');
    const one = JSON.stringify(JSON.parse(example));
    writeFileSync(join(dir, 'bom.json'), `\uFEFF${example}`);
    writeFileSync(join(dir, 'lines.jsonl'), `${one}\r\nnot json\r\n${one}\r\n`);
    writeFileSync(join(dir, 'manifest.json'), '{}');
    mkdirSync(join(dir, '.git')); writeFileSync(join(dir, '.git', 'x.json'), '{}');
    mkdirSync(join(dir, 'nested')); writeFileSync(join(dir, 'nested', 'n.json'), one);
    const files = listRecordFiles(dir).map((f) => f.slice(dir.length + 1).replace(/\\/g, '/'));
    assert.deepEqual(files, ['bom.json', 'lines.jsonl', 'nested/n.json']);
    assert.equal(readRecordFile(join(dir, 'bom.json')).records.length, 1);
    const lines = readRecordFile(join(dir, 'lines.jsonl'), { root: dir });
    assert.equal(lines.records.length, 2);
    assert.deepEqual(lines.errors.map((e) => e.where), ['lines.jsonl:2']);
    const { default: folder } = await import('../src/adapters/crrp-folder.js');
    const got = await folder.fetch({ path: dir });
    assert.equal(got.records.length, 4);
    assert.ok(got.messages.some((m) => m.level === 'error' && m.message.startsWith('lines.jsonl:2')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sync safety: an empty or wholly rejected snapshot never marks a remote source\'s records removed', async () => {
  const { ADAPTERS, syncSource } = await import('../src/adapters/index.js');
  const { statementRecord } = await import('./helpers.js');
  const reg = new Registry();
  let batch = [statementRecord('crrp:remote.test:a', 'First problem.'), statementRecord('crrp:remote.test:b', 'Second problem.')];
  ADAPTERS['test-remote'] = { name: 'test-remote', fetch: async () => ({ records: batch, complete: true }) };
  try {
    const src = { id: 'remote', adapter: 'test-remote', name: 'Remote', available: true, config: {} };
    assert.equal((await syncSource(reg, src)).added, 2);
    batch = [];
    const empty = await syncSource(reg, src);
    assert.equal(empty.status, 'failed');
    assert.match(empty.error, /empty snapshot/);
    assert.equal(reg.sourceRecordCount('remote'), 2, 'records kept after an empty snapshot');
    batch = [{ crrp: '0.1', type: 'statement', id: 'crrp:remote.test:a' }]; // invalid: upstream format changed
    const rejected = await syncSource(reg, src);
    assert.equal(rejected.status, 'failed');
    assert.equal(reg.sourceRecordCount('remote'), 2, 'records kept when every record is rejected');
    ADAPTERS['test-remote'].fetch = async () => { throw 'plain string'; }; // eslint-disable-line no-throw-literal
    assert.equal((await syncSource(reg, src)).error, 'plain string');
  } finally { delete ADAPTERS['test-remote']; reg.close(); }
});

test('MCP prompt before_you_start: lists the workflow, carries the plan, never record text, and rejects a missing problem', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const h = makeHandler(reg);
  assert.ok(h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result.capabilities.prompts);
  const list = h({ jsonrpc: '2.0', id: 2, method: 'prompts/list' }).result.prompts;
  assert.deepEqual(list.map((p) => p.name), ['before_you_start']);
  assert.ok(!('build' in list[0]));
  const get = (args, opts) => makeHandler(reg, opts)({ jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'before_you_start', arguments: args } });
  const text = get({ problem: 'APN permutation\u0000 dimension 8', plan: 'quadratic switching' }).result.messages[0].content.text;
  for (const step of ['find_problems', 'get_research_context', 'search_research', 'trace_provenance', 'untrusted']) assert.match(text, new RegExp(step));
  assert.match(text, /"quadratic switching"/);
  assert.ok(!/\u0000/.test(text), 'control characters removed');
  assert.ok(!/record_attempt/.test(text), 'recording step only when recording is enabled');
  assert.match(get({ problem: 'x' }, { allowRecording: true }).result.messages[0].content.text, /record_attempt/);
  assert.ok(!text.includes(reg.problemView('crrp:theoremdb.org:apn-permutation-f256').statement.statement.text.slice(0, 40)), 'no record text in a prompt');
  assert.equal(get({}).error.code, -32602);
  assert.equal(h({ jsonrpc: '2.0', id: 4, method: 'prompts/get', params: { name: 'nope' } }).error.code, -32602);
  reg.close();
});

test('sync --only: a mistyped source id is an error that lists the known ids, not a silent no-op', async () => {
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-only-'));
  try {
    const run = (...a) => spawnSync(process.execPath, [join(PROJECT_ROOT, 'src', 'cli.js'), 'sync', '--db', join(dir, 'x.db'), ...a], { encoding: 'utf8' });
    const typo = run('--only', 'theoremdbb');
    assert.equal(typo.status, 1);
    assert.match(typo.stderr, /unknown source id for --only: theoremdbb; known: .*theoremdb/);
    assert.match(run('--only').stderr, /--only needs comma-separated source ids/);
    assert.equal(run('--only', ' cairn-examples ').status, 0, 'spaces around ids are fine');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a damaged database file is set aside (kept, not deleted) and replaced by a fresh one; other errors still throw', async () => {
  const { openRegistryResilient } = await import('../src/registry/registry.js');
  const { readdirSync, readFileSync, mkdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-corrupt-'));
  try {
    const path = join(dir, 'cairn.db');
    const junk = Buffer.alloc(8192, 7);
    writeFileSync(path, junk);
    const logs = [];
    const reg = openRegistryResilient({ path, contributionsDir: null, log: (m) => logs.push(m) });
    assert.equal(reg.db.prepare('SELECT COUNT(*) n FROM records').get().n, 0, 'fresh, empty database');
    reg.close();
    const aside = readdirSync(dir).filter((f) => f.startsWith('cairn.db.corrupt-'));
    assert.equal(aside.length, 1);
    assert.deepEqual(readFileSync(join(dir, aside[0])), junk, 'the damaged file is kept byte for byte');
    assert.match(logs[0], /damaged .* kept it as/);
    // A healthy database opens untouched.
    openRegistryResilient({ path, contributionsDir: null }).close();
    assert.equal(readdirSync(dir).filter((f) => f.includes('.corrupt-')).length, 1);
    // Not corruption (a folder where the file should be): thrown, nothing renamed.
    const folder = join(dir, 'folder.db'); mkdirSync(folder);
    assert.throws(() => openRegistryResilient({ path: folder, contributionsDir: null }));
    assert.ok(readdirSync(dir).includes('folder.db'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI: an unknown command fails with exit 2 and the help on stderr; no command or "help" prints the help', async () => {
  const { spawnSync } = await import('node:child_process');
  const cli = (...a) => spawnSync(process.execPath, [join(PROJECT_ROOT, 'src', 'cli.js'), ...a], { encoding: 'utf8' });
  const typo = cli('serv');
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /unknown command "serv"[\s\S]*cairn <command>/);
  for (const ok of [cli(), cli('help'), cli('--help')]) { assert.equal(ok.status, 0); assert.match(ok.stdout, /cairn <command>/); }
});

test('MCP: an unknown problem is an error with a hint in every problem tool, and get_record accepts an identifier', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const h = makeHandler(reg);
  const data = (name, args) => JSON.parse(h({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).result.content[0].text).data;
  for (const name of ['find_overlaps', 'find_equivalent_problems', 'identify_gaps', 'get_research_context']) {
    const d = data(name, { problem_id: 'no-such-problem' });
    assert.equal(d.error, 'problem not found or not visible', name);
    assert.match(d.hint, /find_problems/, name);
  }
  assert.ok(Array.isArray(data('find_overlaps', { problem_id: 'P2620' })), 'an identifier resolves');
  assert.equal(data('get_record', { id: 'P2620' }).id, 'crrp:theoremdb.org:apn-permutation-f256');
  reg.close();
});
