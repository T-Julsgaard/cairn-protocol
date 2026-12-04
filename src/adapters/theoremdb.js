// TheoremDB (https://theoremdb.org): public read API at api.theoremdb.org.
// Records carry license CC0-1.0 in the JSON. Read-only GETs only; write
// endpoints (OAuth) are never called.
import { HttpClient, clip, slugify } from './http.js';

const API = 'https://api.theoremdb.org';

function prov(o, { url, native, version }) {
  return {
    origin: { platform: 'TheoremDB', platform_url: 'https://theoremdb.org', record_url: url, native_id: native, native_version: version, retrieval: { method: 'api', adapter: 'theoremdb', adapter_version: '0.1' } },
    contributors: [
      ...((o.contributors || []).slice(0, 5).map((c) => ({ name: String(c).slice(0, 300), kind: /agent|codex|claude|gpt|service:/i.test(String(c)) ? 'ai_agent' : 'unknown', role: 'author' }))),
      ...(o.attribution?.agent ? [{ name: o.attribution.agent, kind: 'ai_agent', role: 'agent' }] : []),
    ],
    human_involvement: 'unknown',
    created_at: o.created_at || undefined,
    license: { spdx: o.license || (o.source?.license) || 'NOASSERTION', url: 'https://theoremdb.org/terms', redistribution: (o.license || o.source?.license) === 'CC0-1.0' ? 'full' : 'unknown' },
    retrieved_at: new Date().toISOString(),
  };
}

function resolutionToStatus(state) {
  return ({ open: 'open', solved: 'solved', proved: 'proved', disproved: 'disproved', resolved: 'solved' })[state] || 'unknown';
}

export function statementFromTdb(s, { version } = {}) {
  const st = s.public_status?.resolution?.state || s.resolution_state || 'unknown';
  return {
    crrp: '0.1', type: 'statement', id: `crrp:theoremdb.org:${s.slug}`,
    title: s.title,
    statement_kind: (s.page_kind === 'conjecture' || (s.categories || []).includes('conjecture')) ? 'conjecture' : 'open_problem',
    statement: { text: s.statement, format: 'markdown+tex' },
    summary: clip(s.summary || s.context, 600),
    identifiers: [
      { scheme: 'theoremdb', value: `P${s.problem_number}`, url: `https://theoremdb.org/statements/P${s.problem_number}` },
      { scheme: 'x-theoremdb-slug', value: s.slug },
      ...(s.id ? [{ scheme: 'x-theoremdb-content-id', value: s.id }] : []),
    ],
    subject: { keywords: (s.domain_tags || (s.domain ? [s.domain] : [])).filter((t) => !['imported', 'admin-curated'].includes(t)).slice(0, 12) },
    status: { value: resolutionToStatus(st), reported_by: 'TheoremDB public status', note: clip(s.public_status?.summary || s.public_status?.resolution?.reason, 600) },
    provenance: prov({ ...s, license: s.source?.license || s.license || 'CC0-1.0' }, { url: `https://theoremdb.org/statements/P${s.problem_number}`, native: `P${s.problem_number}`, version }),
    visibility: { level: 'public' },
    tags: ['theoremdb'],
  };
}

const GRADE_TO_TYPE = { executable: 'computation', sourced: 'literature', self_reported: 'informal_argument' };

export function researchObject(o, statementId, { version } = {}) {
  const url = `https://theoremdb.org/research/${o.record_ref}`;
  const base = { crrp: '0.1', id: `crrp:theoremdb.org:${o.record_ref}`, title: o.title, visibility: { level: 'public' }, tags: ['theoremdb', `theoremdb-${o.object_type}`], provenance: prov(o, { url, native: o.record_ref, version }) };
  if (o.object_type === 'attempt' || o.object_type === 'trace') {
    const restricted = o.metadata?.restricted_results;
    const coverage = Array.isArray(restricted) ? restricted.map((r) => `${r.year}: ${r.restriction}`).join('; ') : clip(o.scope && JSON.stringify(o.scope), 2000);
    const negative = o.metadata?.unrestricted_search_completed === false || /no .* (found|passed)|rule out|exclu/i.test(o.body || '');
    return {
      ...base, type: 'process', process_kind: 'attempt', about: [statementId],
      summary: clip(o.summary, 600),
      lesson: negative ? clip('Documented searches are restricted; each records a boundary short of the full problem. Check these scopes before repeating a restricted search.', 600) : undefined,
      method: { description: clip(o.body, 8000) },
      scope: { coverage: clip(coverage, 4000), exhaustive: false },
      outcome: negative
        ? { status: 'partial', reason: clip(o.summary, 4000), applicability: 'Only within each listed restriction.', untried_branches: o.metadata?.unrestricted_search_completed === false ? ['Unrestricted search (not completed by any documented source)'] : undefined }
        : { status: o.status === 'completed' ? 'succeeded' : 'inconclusive', reason: clip(o.summary, 4000) },
      links: [{ rel: 'about', target: statementId }, ...(Array.isArray(restricted) ? restricted.filter((r) => r.url).map((r) => ({ rel: 'cites', url: r.url })) : [])],
      ext: { 'theoremdb:evidence_grade': o.evidence_grade, 'theoremdb:status': o.status },
    };
  }
  // claims, artifacts, reviews -> evidence
  const etype = o.object_type === 'artifact' ? 'computation' : (GRADE_TO_TYPE[o.evidence_grade] || 'other');
  const polarity = o.status === 'open' ? 'neutral' : 'partial';
  const repro = o.artifact?.expected_stdout_sha256 ? { instructions: clip(`${o.artifact.entrypoint || ''} (${o.artifact.runtime || ''}). Inline program in the TheoremDB record; Cairn does not execute it.`, 8000), expected_output_sha256: `sha256:${o.artifact.expected_stdout_sha256}` } : undefined;
  return {
    ...base, type: 'evidence',
    claim: { text: clip(`${o.title}. ${o.summary}`, 8000), about: [statementId], polarity, resolves_statement: false, scope: clip(o.scope ? JSON.stringify(o.scope) : undefined, 4000) },
    evidence_type: etype,
    summary: clip(o.summary, 600),
    verification: {
      status: o.evidence_grade === 'self_reported' ? 'unverified' : 'self_reported',
      reported_by: 'TheoremDB',
      method: o.evidence_grade === 'executable' ? 'Executable artifact run by the platform; not reproduced by Cairn.' : o.evidence_grade === 'sourced' ? 'Sourced from cited literature by the contributing agent.' : 'Self-reported.',
      external_grade: [{ scheme: 'theoremdb-evidence-grade', value: String(o.evidence_grade) }],
    },
    ...(repro ? { reproduction: repro } : {}),
    limitations: o.object_type === 'artifact' ? ['Computation reported by the source platform; not re-executed by this registry.'] : undefined,
    links: [{ rel: 'about', target: statementId }, ...(o.source_url ? [{ rel: 'cites', url: o.source_url }] : [])],
    ext: { 'theoremdb:object_type': o.object_type, 'theoremdb:status': o.status },
  };
}

export default {
  name: 'theoremdb',
  description: 'TheoremDB public read API: statements, attempts, claims and artifacts (CC0-1.0).',
  async fetch(config, { mode = 'fixture' } = {}) {
    const http = new HttpClient({ adapter: 'theoremdb', mode, allowHosts: ['api.theoremdb.org'], minIntervalMs: 1500 });
    const meta = await http.getJson(`${API}/v1/meta`, 'meta.json').catch(() => ({}));
    const version = meta.code_version || meta.version || undefined;
    const byId = new Map(); // later (richer) versions of a record replace earlier ones
    const push = (r) => byId.set(r.id, r);
    for (const off of config.directoryOffsets || []) {
      const page = await http.getJson(`${API}/v1/problem-directory?limit=100&offset=${off}`, `problem-directory-o${off}.json`);
      for (const it of page.items || []) if (it.publication_state === 'published') push(statementFromTdb(it, { version }));
    }
    for (const slug of config.statements || []) {
      const ctx = await http.getJson(`${API}/v1/statements/${encodeURIComponent(slug)}`, `statement-${slugify(slug)}.json`);
      const st = statementFromTdb(ctx.statement, { version });
      push(st);
      const q = config.searchQueries?.[slug];
      if (q) {
        const res = await http.getJson(`${API}/v1/research/search?q=${encodeURIComponent(q)}&project=${encodeURIComponent(slug)}&limit=50`, `search-project-${slugify(slug)}.json`);
        for (const o of res.results || []) if (o.project === slug && !o.is_superseded) push(researchObject(o, st.id, { version }));
      }
    }
    return { records: [...byId.values()], complete: false, sourceVersion: version || null, messages: [] };
  },
};
