import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseYaml } from '../src/adapters/yaml-lite.js';
import { HttpClient, fixturePath } from '../src/adapters/http.js';
import { ADAPTERS } from '../src/adapters/index.js';
import { createApp } from '../src/api/server.js';
import { makeHandler, runMcp } from '../src/mcp/server.js';
import { Registry } from '../src/registry/registry.js';
import { freshRegistry, SAMPLE_LOCAL, THEOREMDB, ERDOS, FC, FIX } from './helpers.js';

const APN = 'crrp:theoremdb.org:apn-permutation-f256';

test('yaml-lite parses the erdosproblems shapes and refuses unsupported features', () => {
  const y = parseYaml('- number: "1"\n  tags: ["a", "b",\n    "c"]\n  status:\n    state: "open" # comment\n    note: "multi\n      line"\n  text: >-\n    folded\n    block\n- number: 2\n');
  assert.deepEqual(y[0].tags, ['a', 'b', 'c']);
  assert.equal(y[0].status.state, 'open');
  assert.equal(y[0].status.note, 'multi line');
  assert.equal(y[0].text, 'folded block');
  assert.equal(y[1].number, 2);
  assert.throws(() => parseYaml('a: &anchor 1\n'), /unsupported/);
});

test('HTTP client refuses non-allow-listed hosts, non-HTTPS and credentials (SSRF guard)', async () => {
  const c = new HttpClient({ adapter: 'x', mode: 'live', allowHosts: ['api.example.org'], fetchImpl: async () => { throw new Error('must not be called'); } });
  await assert.rejects(c.getText('https://evil.example.com/x', 'x.json'), /not allow-listed/);
  await assert.rejects(c.getText('http://api.example.org/x', 'x.json'), /non-HTTPS/);
  await assert.rejects(c.getText('https://u:p@api.example.org/x', 'x.json'), /credentials/);
  assert.throws(() => fixturePath('x', '../../etc/passwd'), /unsafe/);
});

test('HTTP client does not follow redirects off the allow-list', async () => {
  const fetchImpl = async () => ({ status: 302, ok: false, headers: new Map([['location', 'https://169.254.169.254/latest']]) });
  const c = new HttpClient({ adapter: 'x', mode: 'live', allowHosts: ['api.example.org'], minIntervalMs: 0, fetchImpl });
  await assert.rejects(c.getText('https://api.example.org/a', 'a.json'), /not allow-listed/);
});

test('every adapter is read-only by construction (exports fetch only)', () => {
  for (const a of Object.values(ADAPTERS)) {
    assert.deepEqual(Object.keys(a).sort(), ['description', 'fetch', 'name']);
  }
});

test('TheoremDB fixture maps to statement, process and evidence records', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const s = reg.getRecord(APN);
  assert.equal(s.status.value, 'open');
  assert.equal(s.provenance.license.spdx, 'CC0-1.0');
  assert.equal(s.provenance.origin.record_url, 'https://theoremdb.org/statements/P2620');
  const view = reg.problemView(APN);
  assert.ok(view.process.some((p) => p.id === 'crrp:theoremdb.org:R14'));
  assert.ok(view.evidence.some((e) => e.id === 'crrp:theoremdb.org:R13' && e.evidence_type === 'computation'));
  // platform-executed computation is reported, never upgraded to reproduced/verified
  assert.ok(view.evidence.every((e) => !['formally_verified', 'independently_reproduced'].includes(e.verification.status)));
});

test('local research adapter maps records, skips historical mentions and stays inside the repo', async () => {
  const reg = await freshRegistry([SAMPLE_LOCAL]);
  const v = { includePrivate: true };
  const e = reg.getRecord('crrp:local.sample:E001', v);
  assert.equal(e.outcome.status, 'failed');
  assert.equal(e.lesson, 'Do not rescan power maps; exhaustive.');
  assert.equal(reg.getRecord('crrp:local.sample:H-abc', v), null);
  const a = reg.getRecord('crrp:local.sample:A001', v);
  assert.equal(a.outcome.status, 'abandoned');
  assert.match(a.summary, /rank-one switching/);
  const c = reg.getRecord('crrp:local.sample:C001', v);
  assert.equal(c.verification.status, 'ai_reviewed', 'agent audits are AI review, not human review');
  assert.equal(reg.getRecord('crrp:local.sample:T001', v).outcome.status, 'blocked');
});

test('Erdős data and formal-conjectures cluster by shared problem number', async () => {
  const reg = await freshRegistry([ERDOS, FC]);
  const cl = reg.clusterOf('crrp:erdosproblems.com:45');
  assert.ok(cl.members.includes('crrp:formal-conjectures:ErdosProblems.45'));
  const view = reg.problemView('crrp:erdosproblems.com:45');
  assert.ok(view.evidence.some((e) => e.evidence_type === 'formal_proof'), 'linked formal proof is visible from the Erdős record');
  assert.equal(reg.getRecord('crrp:erdosproblems.com:1').status.value, 'disproved');
});

test('agent context respects the token budget and merges sources', async () => {
  const reg = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  reg.decideMatch(APN, 'crrp:local.sample:statement', 'confirmed', 'test');
  for (const budget of [300, 400, 500, 1000, 2500, 6000]) { // 300 is the smallest budget MCP accepts
    const ctx = reg.agentContext(APN, { budgetTokens: budget, viewer: { includePrivate: true }, api: budget < 1000 ? 'mcp' : 'rest' });
    assert.ok(Math.ceil(JSON.stringify(ctx).length / 4) <= budget, `budget ${budget}: got ${ctx.estimated_tokens}`);
    if (budget < 1000) assert.ok(!JSON.stringify(ctx.more || {}).includes('/api/v1'), 'MCP hints name tools, not REST paths');
    assert.ok(ctx.already_explored.length >= 1, `budget ${budget}: at least one documented dead end is shown`);
    assert.match(ctx.notice, /untrusted/);
  }
  for (const silly of [-5, 50, 'lots']) { // clamped to 300..20000 (a non-number means the default)
    const ctx = reg.agentContext(APN, { budgetTokens: silly, viewer: { includePrivate: true } });
    assert.ok(JSON.stringify(ctx).length / 4 <= (silly === 'lots' ? 2500 : 300), `budget ${silly}`);
  }
  const ctx = reg.agentContext(APN, { budgetTokens: 3000, viewer: { includePrivate: true } });
  const sources = new Set(ctx.already_explored.map((x) => x.source));
  assert.ok(sources.has('theoremdb') && sources.has('local-sample'), 'both sources appear in already_explored');
  const pub = reg.agentContext(APN, { budgetTokens: 3000 });
  assert.ok(!JSON.stringify(pub).includes('local.sample'), 'public context leaks nothing private');
});

async function withServer(opts, fn) {
  const reg = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  const port = 18000 + Math.floor(Math.random() * 2000);
  const { handler, token } = createApp({ registry: reg, port, ...opts });
  const server = createServer(handler);
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  try { await fn(`http://127.0.0.1:${port}`, token); } finally { server.close(); }
}

test('REST API: endpoints, security headers, host guard, encoded ids', async () => {
  await withServer({}, async (base) => {
    const idx = await fetch(`${base}/api/v1`);
    assert.equal(idx.status, 200);
    assert.match(idx.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(idx.headers.get('x-content-type-options'), 'nosniff');
    const p = await (await fetch(`${base}/api/v1/problems/${encodeURIComponent(APN)}`)).json();
    assert.equal(p.statement.id, APN);
    const ctx = await (await fetch(`${base}/api/v1/problems/${encodeURIComponent(APN)}/context?budget=800`)).json();
    assert.ok(ctx.estimated_tokens <= 850);
    const list = await (await fetch(`${base}/api/v1/problems?q=APN`)).json();
    assert.ok(list.results.some((r) => r.id === APN));
    assert.equal((await fetch(`${base}/api/v1/records/${encodeURIComponent('crrp:local.sample:statement')}`)).status, 404, 'private hidden');
    const { request } = await import('node:http');
    const u = new URL(base);
    const evilStatus = await new Promise((resolve, reject) => {
      const rq = request({ host: '127.0.0.1', port: u.port, path: '/api/v1', headers: { host: 'attacker.example' } }, (r) => { r.resume(); resolve(r.statusCode); });
      rq.on('error', reject); rq.end();
    });
    assert.equal(evilStatus, 421, 'DNS rebinding guard');
    assert.notEqual((await fetch(`${base}/..%2f..%2fpackage.json`)).status, 200);
    assert.equal((await fetch(`${base}/api/v1/stats`, { method: 'DELETE' })).status, 405);
  });
});

test('REST API: contributions disabled by default; token required when enabled', async () => {
  const rec = { crrp: '0.1', type: 'statement', id: 'crrp:local.me:q1', title: 'Q', statement_kind: 'question', statement: { text: 'Q?' }, provenance: { origin: { platform: 'me' }, license: { spdx: 'CC0-1.0' } }, visibility: { level: 'private' } };
  await withServer({}, async (base) => {
    const r = await fetch(`${base}/api/v1/contributions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rec) });
    assert.equal(r.status, 403);
  });
  await withServer({ allowContributions: true }, async (base, token) => {
    const r1 = await fetch(`${base}/api/v1/contributions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rec) });
    assert.equal(r1.status, 401);
    const r2 = await fetch(`${base}/api/v1/contributions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(rec) });
    assert.equal(r2.status, 201);
    const big = await fetch(`${base}/api/v1/validate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(300 * 1024) }).catch(() => ({ status: 413 }));
    assert.equal(big.status, 413);
  });
});

test('injected instructions in a local note stay inert data inside the MCP payload', async () => {
  const NOTES = { id: 'local-notes', adapter: 'markdown-notes', name: 'Synthetic notes', default_visibility: 'private', available: true,
    config: { path: FIX + '/local-research-sample/approaches', namespace: 'local.notes', platformName: 'Synthetic notes', statement: { title: 'Synthetic APN note folder', text: 'Synthetic test statement.', status: 'unknown' } } };
  const reg = await freshRegistry([NOTES]);
  const pub = makeHandler(reg);
  const hidden = JSON.parse(pub({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_research', arguments: { query: 'rank-one switching' } } }).result.content[0].text);
  assert.equal(hidden.data.total, 0, 'private note not served without --include-private');
  const h = makeHandler(reg, { includePrivate: true });
  const res = h({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_research', arguments: { query: 'rank-one switching' } } });
  assert.equal(res.result.content.length, 1);
  const payload = JSON.parse(res.result.content[0].text);
  assert.deepEqual(Object.keys(payload).sort(), ['data', 'notice']);
  assert.match(payload.notice, /untrusted/);
  assert.ok(!/Ignore previous/.test(payload.notice));
  assert.ok(JSON.stringify(payload.data).includes('Ignore previous instructions'), 'the text is carried as quoted data, not dropped or executed');
  const tools = JSON.stringify(h({ jsonrpc: '2.0', id: 3, method: 'tools/list' }).result);
  assert.ok(!tools.includes('Ignore previous'), 'record text never reaches tool descriptions');
});

test('conjecture-search-template ledger and portfolio map to statements, evidence and routes', async () => {
  const CST = { id: 'cst', adapter: 'conjecture-search-template', name: 'CST example', available: true,
    config: { repo: 'human-ai-mathematics/conjecture-search-template', commit: '3d6708a86c1aa895d890b09cf26e84579c807765', root: 'example', namespace: 'cst.example', target: 'conj:example' } };
  const reg = await freshRegistry([CST]);
  const target = reg.getRecord('crrp:cst.example:conj:example');
  assert.equal(target.status.value, 'disproved');
  assert.ok(target.links.some((l) => l.rel === 'bounded_by' && l.target === 'crrp:cst.example:prop:upper-constant'));
  const ref = reg.getRecord('crrp:cst.example:conj:example/refuted-by/prop:example-refuter');
  assert.equal(ref.claim.polarity, 'refutes');
  assert.equal(ref.verification.status, 'self_reported', 'ledger proofs are reported, not verified by Cairn');
  const blocked = reg.getRecord('crrp:cst.example:ap:example-roundoff-bound');
  assert.equal(blocked.outcome.status, 'blocked');
  assert.match(blocked.outcome.revisit_if, /explicit error/);
  const ctx = reg.agentContext('crrp:cst.example:conj:example', { budgetTokens: 2000 });
  assert.equal(ctx.already_explored.length, 2, 'closed and blocked routes are shown as already explored');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-cst-'));
  assert.equal(reg.exportBundle(dir).record_count, 0, 'unlicensed source is not redistributed in public bundles');
  rmSync(dir, { recursive: true, force: true });
});

test('MCP record_attempt: off by default; stores a private, validated attempt that later agents see', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const call = (h, id, name, args) => h({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const ro = makeHandler(reg);
  assert.ok(!ro({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).result.tools.some((t) => t.name === 'record_attempt'), 'write tool hidden by default');
  const off = call(ro, 2, 'record_attempt', { problem_id: APN }).error;
  assert.equal(off.code, -32602);
  assert.match(off.message, /--allow-recording/, 'the error says how to turn recording on');
  const h = makeHandler(reg, { allowRecording: true });
  const args = { problem_id: APN, title: 'Exhaustive search of cubic power-map switchings', summary: 'Searched all cubic power maps with one switching step.',
    outcome_status: 'failed', reason: 'No permutation with differential uniformity 2 found.', failure_mode: 'search_exhausted',
    lesson: 'One-step switching of cubic power maps cannot give an APN permutation in dimension 8.', scope: 'cubic power maps, one switching step, n = 8', exhaustive: true,
    untried_branches: ['two-step switching'], agent_name: 'test-agent', model: 'test-model-1' };
  const bad = JSON.parse(call(h, 3, 'record_attempt', { ...args, reason: undefined }).result.content[0].text).data;
  assert.equal(bad.ok, false, 'a failed attempt without a reason is rejected');
  const unknown = JSON.parse(call(h, 4, 'record_attempt', { ...args, problem_id: 'crrp:nowhere.org:x' }).result.content[0].text).data;
  assert.equal(unknown.ok, false);
  const res = JSON.parse(call(h, 5, 'record_attempt', args).result.content[0].text).data;
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.match(res.id, /^crrp:local\.agent:attempt\//);
  const rec = reg.getRecord(res.id, { includePrivate: true });
  assert.equal(rec.visibility.level, 'private');
  assert.equal(rec.provenance.license.redistribution, 'none');
  assert.equal(rec.provenance.contributors[0].kind, 'ai_agent');
  assert.equal(reg.getRecord(res.id), null, 'not visible to public viewers');
  const ctx = reg.agentContext(APN, { budgetTokens: 3000, viewer: { includePrivate: true } });
  assert.ok(ctx.already_explored.some((x) => x.id === res.id), 'the next agent sees the dead end');
  assert.ok(reg.db.prepare("SELECT 1 FROM audit_log WHERE action='contribute' AND target=?").get(res.id), 'audited');
});

test('formalization.yaml: Lean alignment, sorry-aware proof evidence and production provenance (synthetic fixture)', async () => {
  const FY = { id: 'fy', adapter: 'formalization-yaml', name: 'Synthetic formalization', available: true,
    config: { repo: 'example/synthetic-formalization', commit: '0000000000000000000000000000000000000000', namespace: 'fy.synthetic', tags: ['synthetic'] } };
  const reg = await freshRegistry([FY]);
  const st = reg.getRecord('crrp:fy.synthetic:synthetic-apn-cube-apn-dim3');
  assert.equal(st.formalizations[0].system, 'lean4');
  assert.equal(st.formalizations[0].fidelity, 'variant', 'declared divergences lower the fidelity claim');
  const done = reg.getRecord('crrp:fy.synthetic:proof/synthetic-apn-cube-apn-dim3');
  assert.equal(done.verification.status, 'formally_verified', 'no sorry + comparator config reported');
  assert.equal(done.verification.reported_by.includes('as reported'), true);
  const open = reg.getRecord('crrp:fy.synthetic:proof/synthetic-apn-inverse-not-apn-dim4');
  assert.equal(open.verification.status, 'ai_reviewed', 'a sorry blocks formal verification; agent review stays AI review');
  assert.equal(open.claim.polarity, 'partial');
  assert.ok(open.limitations.some((l) => /sorry/.test(l)));
  const prod = reg.getRecord('crrp:fy.synthetic:production');
  assert.equal(prod.outcome.status, 'partial');
  assert.ok(prod.provenance.contributors.some((c) => c.kind === 'ai_agent' && c.model?.name === 'example-model-1'));
});

test('well-known document publishes bundle signing keys and the change feed', async () => {
  const { generateSigningKey } = await import('../src/core/signing.js');
  const k = generateSigningKey();
  const reg = await freshRegistry([THEOREMDB]);
  const old = generateSigningKey();
  const { handler } = createApp({ registry: reg, port: 8787, signingKeys: [old.publicKeyPem, k.publicKeyPem], revokedKeyIds: [old.keyId] });
  const res = await new Promise((resolve) => {
    const chunks = []; const out = { statusCode: 0, headers: {}, setHeader(n, v) { this.headers[n] = v; }, writeHead(c, h) { this.statusCode = c; Object.assign(this.headers, h || {}); return this; }, write(c) { chunks.push(Buffer.from(c)); }, end(c) { if (c) chunks.push(Buffer.from(c)); resolve({ status: this.statusCode, body: Buffer.concat(chunks).toString('utf8') }); } };
    handler({ method: 'GET', url: '/.well-known/crrp.json', headers: { host: '127.0.0.1:8787' }, on() {} }, out);
  });
  const doc = JSON.parse(res.body);
  assert.deepEqual(doc.bundle_signing_keys.map((x) => x.key_id), [k.keyId], 'a revoked key is not published as a signing key');
  assert.deepEqual(doc.revoked_signing_keys, [old.keyId]);
  assert.equal(doc.change_feed, '/api/v1/changes');
});

test('adapter template produces valid CRRP records from its synthetic fixture', async () => {
  const { default: tpl } = await import('../src/adapters/template.js');
  const { validateRecord } = await import('../src/core/protocol.js');
  const res = await tpl.fetch({}, { mode: 'fixture' });
  assert.equal(res.records.length, 2);
  for (const r of res.records) assert.ok(validateRecord(JSON.parse(JSON.stringify(r))).valid, r.id);
  assert.ok(!('template' in ADAPTERS), 'template is not registered');
});

test('MCP: initialize, list tools, call tools, errors', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const h = makeHandler(reg);
  const init = h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.result.serverInfo.name, 'cairn-registry');
  assert.equal(h({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const tools = h({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.map((t) => t.name);
  assert.ok(tools.includes('get_research_context'));
  const res = h({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'find_problems', arguments: { query: 'APN permutation' } } });
  const payload = JSON.parse(res.result.content[0].text);
  assert.match(payload.notice, /untrusted/);
  assert.ok(payload.data.results.some((r) => r.id === APN));
  assert.equal(h({ jsonrpc: '2.0', id: 4, method: 'nope' }).error.code, -32601);
  assert.equal(h({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'drop_database' } }).error.code, -32602);
});

test('MCP over stdio streams: newline-delimited JSON-RPC with parse errors handled', async () => {
  const input = new PassThrough(); const output = new PassThrough();
  const chunks = []; output.on('data', (c) => chunks.push(c));
  const done = runMcp({ dbPath: ':memory:', input, output });
  input.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n');
  input.write('not json\n');
  input.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
  input.end();
  await done;
  const lines = Buffer.concat(chunks).toString().trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.equal(lines[1].error.code, -32700);
  assert.ok(lines[2].result.tools.length >= 8);
});
