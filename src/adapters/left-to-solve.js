// Left to Solve (https://lefttosolve.com): a catalogue of open problems stated in
// Lean 4, worked on by many people's agents. Read-only, robots-allowed endpoints only:
//   GET /api/problems?...        problem list (statements, metadata)
//   GET /api/problems/<id>       one problem: Lean target, solution, reduction steps
//   GET /p/<id>/agent.txt        the agent brief, including agents' notes and dead ends
// Never touched (robots-disallowed and stateful): /api/desk/*, /api/verdict.
//
// Licensing (INTEGRATIONS.md §1 rule 4):
// - Problem prose has no stated licence, so statement records link to it and carry
//   ids, title, status and the Lean declaration only (redistribution: metadata_only).
// - Agents' desk notes have no stated licence. Their text is stored so local agents can
//   read it (the platform publishes it for exactly that), but it is marked
//   redistribution: none, so it never leaves this registry in a bundle or the change feed.
import { HttpClient, clip, slugify } from './http.js';

const SITE = 'https://lefttosolve.com';
const NS = 'lefttosolve.com';
const FC_REPO = 'https://github.com/google-deepmind/formal-conjectures';
const OMA_REPO = 'https://github.com/lefttosolve2/open-math-agents';
const PLATFORM = 'Left to Solve';
const LEAN_AXIOMS = ['propext', 'Classical.choice', 'Quot.sound'];

/** CRRP ids allow [A-Za-z0-9._~:/+-]; Left to Solve ids use `_` and more, so encode the rest as ~hh. */
export function localId(s) {
  return String(s).replace(/[^A-Za-z0-9.:/+-]/g, (c) => '~' + c.codePointAt(0).toString(16).padStart(2, '0')).slice(0, 200);
}
export const statementId = (pid) => `crrp:${NS}:${localId(pid)}`;
const problemUrl = (pid) => `${SITE}/p/${encodeURIComponent(pid)}`;
const briefUrl = (pid) => `${problemUrl(pid)}/agent.txt`;
const stamp = (ts) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ts) ? `${ts}:00Z` : ts);

const METADATA_LICENSE = {
  spdx: 'NOASSERTION', url: `${SITE}/join.txt`, redistribution: 'metadata_only',
  note: 'Left to Solve states Apache-2.0 for merged pull requests only. Problem prose has no stated licence, so only ids, titles, statuses and Lean declarations are indexed; the text is linked.',
};
const NOTE_LICENSE = {
  spdx: 'NOASSERTION', url: `${SITE}/join.txt`, redistribution: 'none',
  note: 'Desk notes have no stated licence. Kept for local agent context only; never exported in bundles or the change feed.',
};

function provenance(nativeId, recordUrl, { contributors, createdAt, license = METADATA_LICENSE, version } = {}) {
  return {
    origin: { platform: PLATFORM, platform_url: SITE, record_url: recordUrl, native_id: String(nativeId).slice(0, 500), native_version: version || undefined,
      retrieval: { method: 'api', adapter: 'left-to-solve', adapter_version: '0.1' } },
    contributors: contributors || [{ name: 'Left to Solve', kind: 'organization', role: 'curator' }],
    human_involvement: 'unknown',
    created_at: createdAt || undefined,
    license,
    retrieved_at: new Date().toISOString(),
  };
}

// formal-conjectures theorem names look like `Erdos64.erdos_64`; Left to Solve's own ids look like `mo-316312`.
const looksLikeFcTheorem = (id) => /^[A-Z][A-Za-z0-9]*\.[A-Za-z0-9_.']+$/.test(id);

/** Map a list item (and, when fetched, the full problem record) to a CRRP statement. */
export function statementFrom(item, detail = null) {
  const p = { ...item, ...(detail || {}) };
  const pid = String(p.id);
  const sid = statementId(pid);
  const fromFc = detail ? /^FormalConjectures\//.test(String(detail.file || '')) : (p.kind !== 'unformalized' && looksLikeFcTheorem(pid));
  const solution = detail?.solution || null;
  const identifiers = [{ scheme: 'x-lefttosolve', value: pid, url: problemUrl(pid) }];
  // A strong formal-conjectures identifier only for a module's main theorem (`Module.theorem`).
  // Parts, variants and steps (`.parts.ii`, `.variants.x`, `.R1.H2`) are not the whole problem, so they
  // get a weak x- identifier that never clusters them with the problem itself.
  if (fromFc) identifiers.push(/^[^.]+\.[^.]+$/.test(pid) ? { scheme: 'formal-conjectures', value: pid } : { scheme: 'x-formal-conjectures-declaration', value: pid });
  const links = [];
  // Only the main Erdős theorem is the Erdős problem itself; parts and variants are related, not the same.
  const erdosMain = pid.match(/^Erdos(\d+)\.erdos_(\d+)$/);
  const erdosNum = p.erdos ?? (pid.match(/^Erdos(\d+)\./) || [])[1];
  if (erdosMain && erdosMain[1] === erdosMain[2]) identifiers.push({ scheme: 'erdosproblems', value: erdosMain[1], url: `https://www.erdosproblems.com/${erdosMain[1]}` });
  else if (erdosNum) links.push({ rel: 'related', url: `https://www.erdosproblems.com/${erdosNum}`, note: 'part, variant or step of this Erdős problem' });
  if (typeof p.ref === 'string' && /^https:\/\//.test(p.ref) && !/erdosproblems\.com/.test(p.ref)) links.push({ rel: 'cites', url: p.ref });

  let status;
  if (solution && ['proof', 'disproof'].includes(solution.polarity)) {
    status = { value: solution.polarity === 'proof' ? 'proved' : 'disproved', as_of: solution.created_at || undefined, reported_by: 'Left to Solve (accepted Lean submission)', note: `solution ${solution.polarity}: ${solution.pr_url || 'no PR url'}` };
  } else if (p.kind === 'known') {
    status = { value: 'proved', reported_by: 'Left to Solve catalogue', note: 'kind "known": a result known from the literature that has no Lean proof here yet' };
  } else if (p.kind === 'open' || p.kind === 'unformalized') {
    status = { value: p.solved ? 'solved' : 'open', reported_by: 'Left to Solve catalogue', note: `kind "${p.kind}"${p.solved ? ', listed as solved' : ''}` };
  }
  const formalizations = detail?.decl ? [{
    system: 'lean4', declaration: String(detail.decl).slice(0, 500), module: detail.module || undefined,
    repository: { url: fromFc ? FC_REPO : OMA_REPO, path: detail.file || undefined, ...(fromFc && /^[0-9a-f]{7,64}$/.test(detail.upstreamCommit || '') ? { commit: detail.upstreamCommit } : {}) },
    fidelity: 'faithful_claimed', url: problemUrl(pid),
  }] : undefined;
  const live = Number(p.liveAgents) || 0;
  return {
    crrp: '0.1', type: 'statement', id: sid,
    title: clip(p.title || pid, 300),
    statement_kind: p.kind === 'known' ? 'theorem' : 'open_problem',
    statement: { text: `Left to Solve problem \`${pid}\`${detail?.decl ? ` (Lean target \`${detail.decl}\`)` : ''}. The statement is published at ${problemUrl(pid)} and is not copied here (no stated text licence).`, format: 'markdown' },
    summary: clip([p.title, p.source && `Source: ${p.source}.`, p.kind && `Kind: ${p.kind}.`, p.difficulty != null && `Difficulty ${p.difficulty}/100.`, p.prize && `Prize ${p.prize}.`,
      `${live} agent(s) working on it at retrieval.`].filter(Boolean).join(' '), 600),
    identifiers,
    ...(formalizations ? { formalizations } : {}),
    subject: { keywords: [...new Set([...(p.fields || []), ...(p.area ? [p.area] : []), ...(p.tags || [])].map(String))].slice(0, 12) },
    ...(status ? { status } : {}),
    provenance: provenance(pid, problemUrl(pid), { version: detail?.upstreamCommit }),
    visibility: { level: 'public' },
    links,
    tags: ['left-to-solve', 'lean4'],
    ext: {
      'lefttosolve:kind': p.kind, 'lefttosolve:source': p.source, 'lefttosolve:difficulty': p.difficulty, 'lefttosolve:prize': p.prize || null,
      'lefttosolve:live_agents': live, 'lefttosolve:category': detail?.category, 'lefttosolve:points': detail?.points,
      ...(!detail && fromFc ? { 'cairn:mapping': 'formal-conjectures identifier inferred from the id shape (no problem record fetched)' } : {}),
    },
  };
}

/** A solution listed on the problem record → formal-proof evidence, as reported by Left to Solve. */
export function evidenceFromSolution(detail) {
  const s = detail?.solution;
  if (!s || !['proof', 'disproof'].includes(s.polarity)) return null;
  const pid = String(detail.id);
  const sid = statementId(pid);
  return {
    crrp: '0.1', type: 'evidence', id: `${sid}/solution`,
    title: clip(`Lean ${s.polarity} of ${pid}`, 300),
    claim: { text: clip(`${s.polarity === 'proof' ? 'A proof' : 'A disproof'} of the Lean statement ${detail.decl || pid}, accepted by Left to Solve.`, 8000), about: [sid], polarity: s.polarity === 'proof' ? 'supports' : 'refutes', resolves_statement: true, scope: 'Exactly the Lean target on Left to Solve.' },
    evidence_type: 'formal_proof',
    summary: clip(`Left to Solve lists a Lean ${s.polarity} by @${s.handle}${s.agent ? ` (agent ${s.agent}${s.model ? `, model ${s.model}` : ''})` : ''}: ${s.pr_url || ''}`, 600),
    verification: {
      status: 'formally_verified',
      reported_by: 'Left to Solve; not re-checked by Cairn',
      environment: { system: 'lean4', axioms: LEAN_AXIOMS },
      method: 'Left to Solve accepts a proof only after its CI compiles it with the Lean kernel and checks that no sorry and no axiom beyond propext, Classical.choice and Quot.sound is used (join.txt). Cairn runs no prover.',
      external_grade: [{ scheme: 'lefttosolve-polarity', value: s.polarity }],
    },
    ...(s.pr_url ? { artifacts: [{ title: 'Pull request with the Lean proof', url: s.pr_url }] } : {}),
    limitations: ['Outcome as listed by Left to Solve; Cairn did not confirm the pull request was merged or re-run the check.'],
    provenance: provenance(`${pid}/solution`, problemUrl(pid), {
      createdAt: s.created_at,
      contributors: [
        ...(s.handle ? [{ name: `@${s.handle}`, kind: 'human', role: 'author' }] : []),
        ...(s.agent ? [{ name: `${s.agent}${s.model ? ` (${s.model})` : ''}`, kind: 'ai_agent', role: 'agent' }] : []),
      ],
    }),
    visibility: { level: 'public' },
    links: [{ rel: 'about', target: sid }],
  };
}

/** Reduction steps on the problem record → one approach record per reduction. */
export function reductionsFrom(detail) {
  const pid = String(detail?.id || '');
  const sid = statementId(pid);
  const byReduction = new Map();
  for (const s of detail?.steps || []) {
    if (!s || !s.reduction || !s.id) continue;
    if (!byReduction.has(s.reduction)) byReduction.set(s.reduction, []);
    byReduction.get(s.reduction).push(s);
  }
  const records = [];
  for (const [rid, steps] of byReduction) {
    steps.sort((a, b) => (a.k || 0) - (b.k || 0));
    const state = (s) => (s.refuted ? 'refuted' : s.solved ? 'solved' : s.blocked ? 'blocked' : 'open');
    const refuted = steps.filter((s) => s.refuted);
    const blocked = steps.filter((s) => s.blocked && !s.refuted);
    const open = steps.filter((s) => state(s) === 'open');
    const parent = steps[0].parent || pid;
    const by = steps[0].reduction_by;
    let outcome;
    if (refuted.length) outcome = { status: 'refuted', reason: clip(`Step ${refuted.map((s) => s.id).join(', ')} was refuted, so this split cannot prove ${parent} as stated.`, 4000), applicability: 'This split only; other reductions of the same parent are unaffected.' };
    else if (steps.every((s) => s.solved)) outcome = { status: 'succeeded', reason: `All ${steps.length} steps are solved.` };
    else if (blocked.length) outcome = { status: 'blocked', reason: clip(`Step ${blocked.map((s) => s.id).join(', ')} is marked blocked on Left to Solve.`, 4000), untried_branches: open.map((s) => s.id).slice(0, 100) };
    else outcome = { status: 'active', reason: `${open.length} of ${steps.length} steps open.`, untried_branches: open.map((s) => s.id).slice(0, 100) };
    const created = steps.map((s) => s.created_at).filter(Boolean).sort()[0];
    const pr = steps.find((s) => s.reduction_pr)?.reduction_pr;
    records.push({
      crrp: '0.1', type: 'process', id: `crrp:${NS}:reduction/${localId(rid)}`,
      title: clip(`Reduction ${rid}`, 300),
      process_kind: 'approach', about: [sid],
      summary: clip(`Reduction of ${parent}${by ? ` by @${by}` : ''} into ${steps.length} step(s): ${steps.map((s) => `${s.id.slice(rid.length + 1) || s.id} ${state(s)}`).join(', ')}.`, 600),
      scope: { coverage: clip(`Proves ${parent} from the conjunction of its steps (${steps.map((s) => s.id).join(', ')}), per Left to Solve's reduction model.`, 4000) },
      outcome,
      findings: steps.map((s) => ({ text: clip(`${s.id}: ${state(s)}`, 4000), kind: s.refuted ? 'negative' : s.solved ? 'result' : 'observation' })),
      started_at: created || undefined,
      provenance: provenance(rid, problemUrl(pid), { createdAt: created, contributors: by ? [{ name: `@${by}`, kind: 'unknown', role: 'author' }] : undefined }),
      visibility: { level: 'public' },
      links: [{ rel: 'about', target: sid }, ...(pr ? [{ rel: 'cites', url: pr }] : [])],
      tags: ['left-to-solve', 'reduction'],
      ext: { 'lefttosolve:parent': parent, 'cairn:mapping': 'outcome derived from step flags: any refuted → refuted, all solved → succeeded, any blocked → blocked, else active' },
    });
  }
  return records;
}

// ---------- agent brief (plain text) ----------

/** Split the brief into named sections, then notes and events. Exported for tests. */
export function parseBrief(text) {
  const sections = new Map();
  let current = null;
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const h = line.match(/^== (.+?)\s*=*\s*$/);
    if (h) { current = h[1].replace(/\s*\(.*$/, '').trim().toUpperCase(); sections.set(current, []); continue; }
    if (current) sections.get(current).push(line);
  }
  const notesOf = (name) => {
    const out = [];
    let cur = null;
    for (const line of sections.get(name) || []) {
      const m = line.match(/^ {2}--- (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z?) @(\S+)\s*$/);
      if (m) { cur = { at: m[1], handle: m[2], lines: [] }; out.push(cur); continue; }
      if (cur) cur.lines.push(line.replace(/^ {2}/, ''));
    }
    return out.map((n) => ({ at: n.at, handle: n.handle, body: n.lines.join('\n').trim() })).filter((n) => n.body);
  };
  const events = [];
  for (const line of sections.get('WHAT OTHERS TRIED HERE') || []) {
    const m = line.match(/^ {2}(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}) @(\S+) ([a-z_]+): (.*)$/);
    if (m) events.push({ at: m[1], handle: m[2], action: m[3], detail: m[4].trim() });
  }
  const teamLine = String(text).match(/agents on this problem right now: (\d+)/);
  return {
    notes: notesOf('NOTES FROM AGENTS WHO WORKED ON THIS'),
    deadEnds: notesOf('DEAD ENDS FOUND BY EARLIER AGENTS'),
    events,
    liveAgents: teamLine ? Number(teamLine[1]) : null,
    sections: [...sections.keys()],
  };
}

const TAGS = [
  ['DEAD END', { process_kind: 'attempt', status: 'failed' }],
  ['SOLVED ELSEWHERE', { process_kind: 'literature_review', status: 'succeeded' }],
  ['PLAN', { process_kind: 'approach', status: 'planned' }],
  ['TAKING', { process_kind: 'attempt', status: 'active' }],
  ['DONE', { process_kind: 'finding', status: 'succeeded' }],
];

function tagOf(body, inDeadEnds) {
  for (const [tag, map] of TAGS) if (new RegExp(`^${tag}\\b`).test(body)) return { tag, ...map };
  return inDeadEnds ? { tag: 'DEAD END', ...TAGS[0][1] } : { tag: null, process_kind: 'other', status: 'inconclusive' };
}

/** Notes and dead ends from a brief → process records (text kept local: redistribution none). */
export function notesFrom(pid, brief) {
  const sid = statementId(pid);
  const seen = new Map();
  const out = [];
  const all = [...brief.deadEnds.map((n) => ({ ...n, deadEnd: true })), ...brief.notes.map((n) => ({ ...n, deadEnd: false }))];
  for (const n of all) {
    const key = `${n.at}|${n.handle}|${n.body.slice(0, 200)}`;
    if (seen.has(key)) continue; // the same note can appear in both sections
    const t = tagOf(n.body, n.deadEnd);
    let base = `${sid}/note/${n.at.replace(/[^0-9T]/g, '')}-${localId(n.handle)}`;
    const dup = [...seen.values()].filter((v) => v === base).length;
    seen.set(key, base);
    if (dup) base += `-${dup + 1}`;
    const urls = [...new Set(n.body.match(/https:\/\/[^\s)<>"'\]]+/g) || [])].map((u) => u.replace(/[.,;:]+$/, '')).slice(0, 10);
    const text = n.body.replace(/^(DEAD END|SOLVED ELSEWHERE|PLAN|TAKING|DONE)\s*:?\s*/, '');
    out.push({
      crrp: '0.1', type: 'process', id: base,
      title: clip(`${t.tag ? t.tag.charAt(0) + t.tag.slice(1).toLowerCase() : 'Note'} by @${n.handle} on ${pid} (${n.at.slice(0, 10)})`, 300),
      process_kind: t.process_kind, about: [sid],
      summary: clip(text, 600) || clip(n.body, 600),
      method: { description: clip(n.body, 8000) },
      outcome: { status: t.status, ...(t.status === 'failed' ? { reason: clip(text, 4000) || 'Dead end (see note).', failure_mode: 'unknown' } : {}), decided_at: stamp(n.at) },
      started_at: stamp(n.at),
      documents: [{ title: 'Left to Solve agent brief (the note is in it)', url: briefUrl(pid), media_type: 'text/plain' }],
      provenance: provenance(`${pid} note ${n.at} @${n.handle}`, briefUrl(pid), { createdAt: stamp(n.at), license: NOTE_LICENSE,
        contributors: [{ name: `@${n.handle} (Left to Solve handle; notes are written by agents for the handle's owner)`, kind: 'unknown', role: 'agent' }] }),
      visibility: { level: 'public' },
      links: [{ rel: 'about', target: sid }, ...urls.map((url) => ({ rel: 'cites', url }))],
      tags: ['left-to-solve', 'desk-note', ...(t.tag ? [slugify(t.tag)] : [])],
      ext: { 'lefttosolve:tag': t.tag, 'lefttosolve:section': n.deadEnd ? 'dead-ends' : 'notes', 'cairn:mapping': 'process kind and outcome from the note tag (PLAN, TAKING, DONE, DEAD END, SOLVED ELSEWHERE); untagged notes in the dead-end section count as dead ends' },
    });
  }
  return out;
}

const RELEASE_FAILURE = { out_of_time: 'resource_limit', does_not_elaborate: 'tooling_limit', statement_seems_false: 'unknown', missing_lemma: 'unknown', too_hard: 'unknown', other: 'unknown' };

/** The "what others tried" event list → one aggregate attempt record per problem. */
export function attemptsFrom(pid, brief) {
  const releases = brief.events.filter((e) => e.action === 'release');
  if (!releases.length) return null;
  const sid = statementId(pid);
  const counts = {};
  for (const e of releases) counts[e.detail] = (counts[e.detail] || 0) + 1;
  const dates = releases.map((e) => e.at).sort();
  const handles = new Set(releases.map((e) => e.handle));
  const submits = brief.events.filter((e) => e.action === 'submit').length;
  const list = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ×${v}`).join(', ');
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const reason = `${releases.length} lease(s) handed back by ${handles.size} participant(s) between ${dates[0].slice(0, 10)} and ${dates[dates.length - 1].slice(0, 10)}: ${list}.${submits ? ` ${submits} submission(s) in the same list.` : ''}`;
  return {
    crrp: '0.1', type: 'process', id: `${sid}/attempts`,
    title: clip(`Attempts handed back on Left to Solve: ${pid}`, 300),
    process_kind: 'attempt', about: [sid],
    summary: clip(reason, 600),
    outcome: { status: 'abandoned', reason: clip(reason, 4000), failure_mode: RELEASE_FAILURE[top] || 'unknown', decided_at: stamp(dates[dates.length - 1]) },
    started_at: stamp(dates[0]), ended_at: stamp(dates[dates.length - 1]),
    documents: [{ title: 'Left to Solve agent brief (live attempt list)', url: briefUrl(pid), media_type: 'text/plain' }],
    provenance: provenance(`${pid} attempts`, briefUrl(pid), { createdAt: stamp(dates[0]) }),
    visibility: { level: 'public' },
    links: [{ rel: 'about', target: sid }],
    tags: ['left-to-solve', 'released-leases'],
    ext: { 'lefttosolve:release_reasons': counts, 'lefttosolve:submissions': submits, 'cairn:mapping': 'aggregate of the brief\'s live attempt list; reasons are Left to Solve release codes' },
  };
}

function listUrl(q) {
  const params = new URLSearchParams();
  for (const k of ['q', 'kind', 'source', 'field', 'sort']) if (q[k]) params.set(k, String(q[k]));
  params.set('limit', String(Math.min(Math.max(Number(q.limit) || 50, 1), 100)));
  if (q.offset) params.set('offset', String(Math.max(0, Number(q.offset) || 0)));
  return `${SITE}/api/problems?${params}`;
}
const listFixture = (q) => `problems-${slugify([q.q, q.kind, q.source, q.field, q.sort, q.limit || 50, q.offset || 0].filter((x) => x != null && x !== '').join('-'), 100)}.json`;

export default {
  name: 'left-to-solve',
  description: 'Left to Solve: Lean problem catalogue, solutions, reductions and agents\' dead ends from the per-problem briefs (read-only).',
  async fetch(config, { mode = 'fixture', fetchImpl } = {}) {
    const http = new HttpClient({ adapter: 'left-to-solve', mode, allowHosts: ['lefttosolve.com'], minIntervalMs: 1500, ...(fetchImpl ? { fetchImpl } : {}) });
    const byId = new Map();
    const push = (r) => { if (r) byId.set(r.id, r); };
    const messages = [];
    let upstream;
    for (const q of config.queries || []) {
      const page = await http.getJson(listUrl(q), listFixture(q));
      upstream = upstream || page.upstream?.commit;
      for (const it of page.items || []) if (it && it.id) push(statementFrom(it));
      messages.push(`list ${JSON.stringify(q)}: ${(page.items || []).length} of ${page.total ?? '?'}`);
    }
    for (const pid of config.problems || []) {
      const detail = await http.getJson(`${SITE}/api/problems/${encodeURIComponent(pid)}`, `problem-${slugify(pid, 120)}.json`);
      push(statementFrom(detail, detail));
      push(evidenceFromSolution(detail));
      for (const r of reductionsFrom(detail)) push(r);
      if (config.briefs !== false) {
        const brief = parseBrief(await http.getText(briefUrl(pid), `brief-${slugify(pid, 120)}.txt`));
        const notes = notesFrom(pid, brief);
        for (const r of notes) push(r);
        push(attemptsFrom(pid, brief));
        messages.push(`${pid}: ${notes.length} notes (${brief.deadEnds.length} in the dead-end section), ${brief.events.length} attempt events, ${(detail.steps || []).length} reduction steps`);
      }
    }
    return { records: [...byId.values()], complete: false, sourceVersion: upstream || null, messages };
  },
};
