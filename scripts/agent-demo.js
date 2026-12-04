#!/usr/bin/env node
// Scripted agent workflow over the real MCP stdio transport.
// It spawns `node src/mcp/server.js` exactly as an MCP client would, then:
//   0. asks what the registry contains,
//   1. finds a problem by text,
//   2. asks for a token-budgeted research context,
//   3. checks whether a planned approach was already explored (search),
//   4. traces provenance of a finding back to its source.
//   5. (--record) files its own dead end with record_attempt and sees it in the next context.
//      This runs against a TEMPORARY COPY of the database, so the real registry is untouched.
// Usage: node scripts/agent-demo.js [--include-private] [--record] [--plan "rank-one switching of quadratic seeds"]
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { copyFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const recordMode = process.argv.includes('--record');
const includePrivate = process.argv.includes('--include-private') || recordMode;
let tmp = null;
const env = { ...process.env };
if (recordMode) {
  tmp = mkdtempSync(join(tmpdir(), 'cairn-demo-'));
  const src = process.env.CAIRN_DB || join(root, 'data', 'cairn.db');
  for (const ext of ['', '-wal', '-shm']) if (existsSync(src + ext)) copyFileSync(src + ext, join(tmp, 'demo.db' + ext));
  env.CAIRN_DB = join(tmp, 'demo.db');
}
const planIdx = process.argv.indexOf('--plan');
const plan = planIdx > 0 ? process.argv[planIdx + 1] : 'quadratic switching permutation';

const child = spawn(process.execPath, [join(root, 'src', 'mcp', 'server.js'), ...(includePrivate ? ['--include-private'] : []), ...(recordMode ? ['--allow-recording'] : [])], { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] });
const rl = createInterface({ input: child.stdout });
const pending = new Map();
rl.on('line', (line) => { const msg = JSON.parse(line); pending.get(msg.id)?.(msg); pending.delete(msg.id); });
let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve) => { pending.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
}
async function tool(name, args) {
  const res = await rpc('tools/call', { name, arguments: args });
  const text = res.result.content[0].text;
  return { bytes: text.length, tokens: Math.ceil(text.length / 4), data: JSON.parse(text).data };
}

const log = (...a) => console.log(...a);
await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'agent-demo', version: '0.1' }, capabilities: {} });
child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

const overview = await tool('registry_overview', {});
log(`0. registry_overview → ${overview.data.totals.records} records from ${overview.data.sources.length} sources (${overview.tokens} tokens): ${overview.data.sources.map((x) => `${x.id} ${x.records}`).join(', ')}`);

const found = await tool('find_problems', { query: 'APN permutation 256', limit: 5 });
log(`1. find_problems → ${found.data.total} results (${found.tokens} tokens)`);
for (const r of found.data.results.slice(0, 3)) log(`   - ${r.id} [${r.status}] sources: ${r.cluster_sources.join(', ')}; ${r.counts.process} process, ${r.counts.negative} dead end${r.counts.negative === 1 ? "" : "s"}, ${r.counts.evidence} evidence`);
const target = found.data.results.find((r) => r.id.startsWith('crrp:theoremdb.org:')) || found.data.results[0];

const ctx = await tool('get_research_context', { problem_id: target.id, budget_tokens: 2000, focus: plan });
log(`2. get_research_context(${target.id}, budget 2000) → ${ctx.tokens} tokens; status per source: ${ctx.data.status_by_source.map((s) => `${s.source}=${s.status}`).join(', ')}`);
log(`   already explored: ${ctx.data.already_explored.length} of ${ctx.data.counts.process} process records shown (${ctx.data.counts.negative} negative, listed first); evidence: ${ctx.data.evidence.length} of ${ctx.data.counts.evidence} shown`);
for (const x of ctx.data.already_explored.slice(0, 4)) log(`   - [${x.source}] ${x.outcome}: ${x.title} — ${x.lesson || ''}`.slice(0, 220));

const hits = await tool('search_research', { query: plan, type: 'process', limit: 5 });
log(`3. Before starting "${plan}": search_research → ${hits.data.total} related process records (${hits.tokens} tokens)`);
for (const x of hits.data.results.slice(0, 5)) log(`   - [${x.source_id}] ${x.status}: ${x.title}`.slice(0, 200));
const prior = hits.data.results.filter((x) => ['failed', 'abandoned', 'refuted', 'superseded', 'partial'].includes(x.status));
log(prior.length ? `   → ${prior.length} documented negative/partial results overlap the plan: read their scope before repeating.` : '   → no documented dead end matches this plan.');

const first = ctx.data.evidence[0] || ctx.data.already_explored[0];
if (first) {
  const prov = await tool('trace_provenance', { id: first.id });
  const o = prov.data.provenance?.origin || {};
  log(`4. trace_provenance(${first.id}) → platform "${o.platform}", record ${o.record_url || '(local, no URL)'}, license ${prov.data.provenance?.license?.spdx}, ${prov.data.versions?.length || 0} version(s), hash ${String(prov.data.content_hash).slice(0, 23)}…`);
}
if (recordMode) {
  const rec = await tool('record_attempt', { problem_id: target.id, title: 'Demo: two-step switching of quadratic seeds (illustrative)',
    summary: 'Illustrative demo record written by scripts/agent-demo.js; not a research result.', outcome_status: 'abandoned',
    reason: 'Demo only: shows how an agent leaves a structured dead end.', lesson: 'Demo lesson: check scope before repeating.',
    scope: 'demo scope only', agent_name: 'agent-demo script' });
  log(`5. record_attempt → ok=${rec.data.ok}, id ${rec.data.id}, visibility ${rec.data.visibility}`);
  const after = await tool('get_research_context', { problem_id: target.id, budget_tokens: 2000, focus: 'two-step switching demo' });
  log(`   next agent's context lists it under already_explored: ${after.data.already_explored.some((x) => x.id === rec.data.id)}`);
}
child.stdin.end();
await new Promise((r) => child.on('exit', r));
if (tmp) rmSync(tmp, { recursive: true, force: true });
