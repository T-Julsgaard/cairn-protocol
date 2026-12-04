// teorth/erdosproblems (Apache-2.0): status metadata for the Erdős problems.
// The repository's data/problems.yaml holds numbers, statuses, OEIS links and
// tags, but NOT the problem statements (those live on erdosproblems.com, whose
// text has no stated license). So statement records carry a pointer, not text.
import { HttpClient } from './http.js';
import { parseYaml } from './yaml-lite.js';

const URL_YAML = 'https://raw.githubusercontent.com/teorth/erdosproblems/main/data/problems.yaml';

function mapStatus(s) {
  const v = String(s || '').replace(/\s*\(Lean\)\s*/, '').trim();
  return ({ open: 'open', proved: 'proved', disproved: 'disproved', solved: 'solved', falsifiable: 'open', verifiable: 'open',
    decidable: 'open', 'not provable': 'open', 'not disprovable': 'open', independent: 'independent' })[v] || 'unknown';
}

export function erdosStatement(p, { sourceVersion } = {}) {
  const n = String(p.number);
  const st = p.status?.state;
  const history = [];
  if (p.informal_status?.state) history.push({ value: mapStatus(p.informal_status.state), as_of: p.informal_status.last_update || undefined, reported_by: 'erdosproblems (informal status)', note: `raw: ${p.informal_status.state}` });
  if (p.formal_status?.state) history.push({ value: 'unknown', as_of: p.formal_status.last_update || undefined, reported_by: 'erdosproblems (formal status)', note: `formal status: ${p.formal_status.state}${p.formal_status.url ? ' ' + p.formal_status.url : ''}` });
  const identifiers = [{ scheme: 'erdosproblems', value: n, url: `https://www.erdosproblems.com/${n}` }];
  for (const o of p.oeis || []) if (/^A\d{6}$/.test(o)) identifiers.push({ scheme: 'oeis', value: o, url: `https://oeis.org/${o}` });
  return {
    crrp: '0.1', type: 'statement', id: `crrp:erdosproblems.com:${n}`,
    title: `Erdős Problem #${n}`,
    statement_kind: 'open_problem',
    statement: { text: `Erdős Problem #${n}. The statement text is published at https://www.erdosproblems.com/${n} and is not redistributed here (no stated text license).`, format: 'text' },
    summary: `Erdős Problem #${n}${p.prize && p.prize !== 'no' ? ` (prize ${p.prize})` : ''}. Status per erdosproblems data: ${st || 'unknown'}.${(p.tags || []).length ? ' Tags: ' + p.tags.join(', ') + '.' : ''}`,
    identifiers,
    subject: { keywords: p.tags || [] },
    status: { value: mapStatus(st), as_of: p.status?.last_update || undefined, reported_by: 'erdosproblems.com via teorth/erdosproblems', note: `raw status: ${st}` },
    status_history: history,
    provenance: {
      origin: { platform: 'Erdős Problems (teorth/erdosproblems data)', platform_url: 'https://www.erdosproblems.com', record_url: `https://www.erdosproblems.com/${n}`, native_id: n, native_version: sourceVersion || undefined, retrieval: { method: 'git', adapter: 'erdosproblems', adapter_version: '0.1' } },
      contributors: [{ name: 'erdosproblems.com contributors (T. Bloom et al.)', kind: 'organization', role: 'curator' }],
      license: { spdx: 'Apache-2.0', url: 'https://github.com/teorth/erdosproblems/blob/main/LICENSE', redistribution: 'full', note: 'Applies to the metadata in teorth/erdosproblems; statement text is not included.' },
      retrieved_at: new Date().toISOString(),
    },
    visibility: { level: 'public' },
    tags: ['erdos-problems'],
  };
}

export default {
  name: 'erdosproblems',
  description: 'Erdős problem statuses from teorth/erdosproblems data/problems.yaml (read-only).',
  async fetch(config, { mode = 'fixture' } = {}) {
    const http = new HttpClient({ adapter: 'erdosproblems', mode, allowHosts: ['raw.githubusercontent.com'] });
    const text = await http.getText(URL_YAML, 'problems.yaml');
    const data = parseYaml(text);
    if (!Array.isArray(data)) throw new Error('problems.yaml: expected a list');
    const only = config.numbers ? new Set(config.numbers.map(String)) : null;
    const records = data.filter((p) => p && p.number && (!only || only.has(String(p.number)))).map((p) => erdosStatement(p, { sourceVersion: config.sourceVersion }));
    return { records, complete: !only, sourceVersion: config.sourceVersion || null, messages: [] };
  },
};
