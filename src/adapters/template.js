// TEMPLATE for a new platform adapter. Copy this file to src/adapters/<your-platform>.js,
// rename `name`, replace the mapping, register it in src/adapters/index.js and add a
// source entry to config/sources.json. Record fixtures with `node src/cli.js sync --live --record --only <id>`.
//
// Rules (INTEGRATIONS.md §1): read-only GET over HTTPS to allow-listed hosts only, stable
// namespaced ids, licenses per record, never invent verification, and heuristics
// marked in ext["cairn:mapping"].
import { HttpClient, clip, slugify } from './http.js';

const API = 'https://api.example.org/v1/problems';   // the platform's public endpoint
const HOST = 'api.example.org';
const NS = 'example.org';                             // a domain the platform controls

/** Map one native problem to a CRRP statement record. */
export function statementFrom(p) {
  return {
    crrp: '0.1', type: 'statement', id: `crrp:${NS}:${slugify(String(p.id), 120)}`,
    title: clip(p.title, 300),
    statement_kind: 'open_problem',
    statement: { text: clip(p.statement || p.title, 20000), format: 'markdown+tex' },
    identifiers: (p.erdos ? [{ scheme: 'erdosproblems', value: String(p.erdos) }] : []),   // cross-references make exact matching possible
    status: p.status ? { value: p.status === 'solved' ? 'solved' : 'open', reported_by: 'Example platform', note: `raw status: ${p.status}` } : undefined,
    provenance: {
      origin: { platform: 'Example platform', platform_url: 'https://example.org', record_url: `https://example.org/problems/${encodeURIComponent(p.id)}`, native_id: String(p.id),
        retrieval: { method: 'api', adapter: 'example', adapter_version: '0.1' } },
      license: { spdx: 'CC-BY-4.0', redistribution: 'full' },   // the platform's actual license
      retrieved_at: new Date().toISOString(),
    },
    visibility: { level: 'public' },
  };
}

/** Map one native attempt to a CRRP process record. Keep the scope: a negative result only counts within it. */
export function attemptFrom(a, problemId) {
  const failed = a.result === 'failed';
  return {
    crrp: '0.1', type: 'process', id: `crrp:${NS}:attempt/${slugify(String(a.id), 120)}`,
    title: clip(a.title, 300), process_kind: 'attempt', about: [problemId],
    summary: clip(a.summary, 600), lesson: a.lesson ? clip(a.lesson, 600) : undefined,
    scope: a.scope ? { coverage: clip(a.scope, 4000) } : undefined,
    outcome: failed ? { status: 'failed', reason: clip(a.reason || 'Reported as failed by the platform.', 4000) } : { status: 'active' },
    provenance: {
      origin: { platform: 'Example platform', native_id: String(a.id), retrieval: { method: 'api', adapter: 'example', adapter_version: '0.1' } },
      contributors: a.agent ? [{ name: clip(a.agent, 200), kind: 'ai_agent', role: 'agent' }] : [],
      license: { spdx: 'CC-BY-4.0', redistribution: 'full' },
      retrieved_at: new Date().toISOString(),
    },
    visibility: { level: 'public' },
    ext: a.result && !['failed', 'active'].includes(a.result) ? { 'cairn:mapping': { heuristic: `native result "${a.result}" mapped to active` } } : undefined,
  };
}

export default {
  name: 'template',
  description: 'Template adapter (not registered). Copy and adapt.',
  async fetch(config, { mode = 'fixture' } = {}) {
    const http = new HttpClient({ adapter: 'template', mode, allowHosts: [HOST] });
    const data = await http.getJson(API, 'problems.json');
    const records = [];
    for (const p of data.problems || []) {
      const st = statementFrom(p);
      records.push(st, ...(p.attempts || []).map((a) => attemptFrom(a, st.id)));
    }
    return { records, complete: true, sourceVersion: data.version || null, messages: [] };
  },
};
