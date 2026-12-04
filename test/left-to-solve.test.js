import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import lts, { parseBrief, reductionsFrom, statementFrom, localId } from '../src/adapters/left-to-solve.js';
import { syncSource } from '../src/adapters/index.js';
import { freshRegistry, ERDOS, FC, FIX } from './helpers.js';

const LTS = {
  id: 'left-to-solve', adapter: 'left-to-solve', name: 'Left to Solve', available: true,
  config: {
    queries: [{ source: 'Erdős Problems', limit: 100 }, { q: 'APN', limit: 50 }],
    problems: ['Erdos64.erdos_64', 'Erdos4.erdos_4', 'aist-apn-x3-trace-ccz-permutation'],
  },
};
const E64 = `crrp:lefttosolve.com:${localId('Erdos64.erdos_64')}`;

test('Left to Solve brief parser finds notes, dead ends, attempt events and live agents', () => {
  const b = parseBrief(readFileSync(join(FIX, 'left-to-solve', 'brief-erdos64-erdos-64.txt'), 'utf8'));
  assert.ok(b.deadEnds.length >= 5, 'dead-end section parsed');
  assert.ok(b.deadEnds.every((n) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(n.at) && n.handle && n.body));
  assert.ok(b.notes.some((n) => /^DONE\b/.test(n.body)));
  assert.ok(b.events.some((e) => e.action === 'release' && e.detail === 'too_hard'));
  assert.equal(typeof b.liveAgents, 'number');
  // section headers and instructions in the brief never leak into note bodies
  assert.ok(b.notes.concat(b.deadEnds).every((n) => !/^== /m.test(n.body)));
});

test('Left to Solve fixture syncs: statements, dead ends, reductions and a reported Lean proof', async () => {
  const reg = await freshRegistry([LTS]);
  const run = reg.db.prepare("SELECT * FROM sync_runs WHERE source_id='left-to-solve'").get();
  assert.equal(run.status, 'ok');
  assert.equal(run.rejected, 0, 'every mapped record validates');

  const st = reg.getRecord(E64);
  assert.equal(st.status.value, 'open');
  assert.ok(st.identifiers.some((i) => i.scheme === 'erdosproblems' && i.value === '64'));
  assert.ok(st.identifiers.some((i) => i.scheme === 'formal-conjectures' && i.value === 'Erdos64.erdos_64'));
  assert.equal(st.provenance.license.redistribution, 'metadata_only');
  assert.ok(!/Does every finite graph/.test(st.statement.text), 'prose statement is linked, not copied');

  const dead = reg.db.prepare("SELECT record_json FROM records WHERE source_id='left-to-solve' AND id LIKE ? ").all(`${E64}/note/%`).map((r) => JSON.parse(r.record_json));
  const failed = dead.filter((r) => r.outcome.status === 'failed');
  assert.ok(failed.length >= 5, 'dead ends become failed process records');
  assert.ok(failed.every((r) => r.outcome.reason && r.provenance.license.redistribution === 'none'));
  assert.ok(dead.some((r) => r.ext['lefttosolve:tag'] === 'DONE' && r.outcome.status === 'succeeded'));

  const reductions = reg.db.prepare("SELECT record_json FROM records WHERE id LIKE 'crrp:lefttosolve.com:reduction/%'").all().map((r) => JSON.parse(r.record_json));
  assert.ok(reductions.length > 10);
  assert.ok(reductions.every((r) => r.about[0] === E64 && ['refuted', 'succeeded', 'blocked', 'active'].includes(r.outcome.status)));

  const proof = reg.getRecord(`crrp:lefttosolve.com:${localId('Erdos4.erdos_4')}/solution`);
  assert.equal(proof.evidence_type, 'formal_proof');
  assert.equal(proof.verification.status, 'formally_verified');
  assert.equal(proof.verification.environment.system, 'lean4');
  assert.match(proof.verification.reported_by, /not re-checked by Cairn/);

  assert.ok(reg.getRecord(`${E64}/attempts`).summary.includes('handed back'));
});

test('Left to Solve joins Erdős and formal-conjectures records by main theorem only', async () => {
  const reg = await freshRegistry([ERDOS, FC]);
  await syncSource(reg, LTS, { mode: 'fixture' });
  // the ERDOS helper only syncs a few problems, so add #64 from the full fixture run
  await syncSource(reg, { ...ERDOS, config: {} }, { mode: 'fixture' });
  reg.recomputeMatches();
  const cl = reg.clusterOf(E64);
  assert.ok(cl.members.includes('crrp:erdosproblems.com:64'));
  assert.ok(cl.members.includes('crrp:formal-conjectures:ErdosProblems.64'));
  // a part or variant is never clustered with the whole problem
  const parts = reg.db.prepare("SELECT id FROM records WHERE source_id='left-to-solve' AND type='statement' AND (id LIKE '%.parts.%' OR id LIKE '%.variants.%')").all().map((r) => r.id);
  assert.ok(parts.length > 0);
  for (const id of parts) assert.equal(reg.clusterOf(id).members.length, 1, `${id} stays on its own`);

  const ctx = reg.agentContext('crrp:erdosproblems.com:64', { budgetTokens: 2000 });
  assert.ok(ctx.already_explored.some((x) => x.source === 'left-to-solve' && x.outcome === 'failed'), 'agents see Left to Solve dead ends from the Erdős record');
});

test('Left to Solve records never leave the registry in public bundles or the public change feed', async () => {
  const reg = await freshRegistry([LTS]);
  const dir = mkdtempSync(join(tmpdir(), 'cairn-lts-'));
  try {
    const m = reg.exportBundle(dir);
    assert.equal(m.record_count, 0);
    assert.ok(!readFileSync(join(dir, 'records.jsonl'), 'utf8').includes('lefttosolve.com'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  let cursor = '';
  for (let i = 0; i < 50; i++) {
    const page = reg.changes({ cursor, limit: 100 });
    assert.equal(page.changes.length, 0, 'not redistributable in full, so not in the public feed');
    cursor = page.next_cursor;
    if (page.complete) break;
  }
  assert.ok(reg.changes({ limit: 500, viewer: { includePrivate: true } }).changes.length > 0, 'an operator view still sees them');
});

test('Left to Solve adapter only GETs robots-allowed paths on lefttosolve.com', async () => {
  const urls = [];
  const fetchImpl = async (url, opts) => {
    urls.push({ url, method: opts.method });
    const u = new URL(url);
    let name;
    if (u.pathname === '/api/problems') name = u.searchParams.get('q') ? 'problems-apn-50-0.json' : 'problems-erdos-problems-100-0.json';
    else if (u.pathname.startsWith('/api/problems/')) name = `problem-${decodeURIComponent(u.pathname.split('/')[3]).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    else name = `brief-${decodeURIComponent(u.pathname.split('/')[2]).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`;
    return new Response(readFileSync(join(FIX, 'left-to-solve', name), 'utf8'), { status: 200 });
  };
  const res = await lts.fetch({ ...LTS.config, minIntervalMs: 0 }, { mode: 'live', fetchImpl });
  assert.ok(res.records.length > 100);
  assert.ok(urls.length === 8);
  for (const { url, method } of urls) {
    const u = new URL(url);
    assert.equal(method, 'GET');
    assert.equal(u.hostname, 'lefttosolve.com');
    assert.ok(!/^\/api\/(desk|verdict)/.test(u.pathname), `robots-disallowed path requested: ${u.pathname}`);
  }
});

test('Left to Solve reduction outcome follows its step flags', () => {
  const step = (k, flags) => ({ id: `P.x.R1.H${k}`, reduction: 'P.x.R1', parent: 'P.x', k, ...flags });
  const [r1] = reductionsFrom({ id: 'P.x', steps: [step(1, { solved: true }), step(2, { refuted: true })] });
  assert.equal(r1.outcome.status, 'refuted');
  const [r2] = reductionsFrom({ id: 'P.x', steps: [step(1, { solved: true }), step(2, { solved: true })] });
  assert.equal(r2.outcome.status, 'succeeded');
  const [r3] = reductionsFrom({ id: 'P.x', steps: [step(1, { solved: true }), step(2, {})] });
  assert.equal(r3.outcome.status, 'active');
  assert.deepEqual(r3.outcome.untried_branches, ['P.x.R1.H2']);
  // statement mapping without a fetched problem record: no strong id for parts
  const part = statementFrom({ id: 'Erdos552.erdos_552.parts.ii', title: 'x', kind: 'open' });
  assert.ok(!part.identifiers.some((i) => i.scheme === 'formal-conjectures' || i.scheme === 'erdosproblems'));
});
