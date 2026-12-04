// Local research repository adapter for the "research/records" layout
// (schema_version 1: approaches, claims, experiments, loose_ends, tasks), as
// used by a local research repository on the 8-bit APN permutation problem.
//
// Read-only: files are parsed as data, never executed. Records default to
// visibility "private" without a public stub; they must never leave the local
// registry (public bundle export filters them out).
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, normalize, sep } from 'node:path';
import { clip } from './http.js';

const GENERIC = /^Historical (approach|claim)/i;

function safeJoin(root, rel) {
  const p = normalize(join(root, rel));
  if (!p.startsWith(normalize(root) + sep)) throw new Error(`path escapes repository: ${rel}`);
  return p;
}

function firstParagraph(root, relPath, cache) {
  if (!relPath || !/\.md$/.test(relPath)) return null;
  if (cache.has(relPath)) return cache.get(relPath);
  let out = null;
  try {
    const p = safeJoin(root, relPath);
    if (existsSync(p) && statSync(p).size < 2_000_000) {
      const text = readFileSync(p, 'utf8');
      const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('#') && !x.startsWith('|') && !x.startsWith('```'));
      out = paras[0] ? paras[0].replace(/\s+/g, ' ') : null;
    }
  } catch { out = null; }
  cache.set(relPath, out);
  return out;
}

const NEG_RE = /\b(exclu|no (apn|solution|completion|witness)|unsat|obstruct|impossible|closed|fails?|none\b|rul(e|ed) out|cannot|shelved|stop)/i;

function verificationFor(v) {
  const s = String(v || '');
  if (/formal/i.test(s) && !/not_formal|not formal/i.test(s)) return { status: 'unverified', note: s };
  if (/independent.*(PASS|check|control|replay|certificate)/i.test(s) && !/UNKNOWN/.test(s)) return { status: 'independently_reproduced', note: s };
  if (/independent|audit|review/i.test(s)) return { status: 'ai_reviewed', note: s };
  if (s === 'historical_report') return { status: 'self_reported', note: s };
  return { status: 'unverified', note: s };
}

export default {
  name: 'research-records',
  description: 'Local research repository with research/records/<kind>/*.json (schema_version 1). Private by default.',
  async fetch(config) {
    const root = resolve(config.path);
    const recDir = join(root, 'research', 'records');
    if (!existsSync(recDir)) throw new Error(`no research/records directory under ${root}`);
    const ns = config.namespace; // e.g. local.apn8
    if (!/^local\.[a-z0-9-]+$/.test(ns)) throw new Error('namespace must look like local.<name>');
    const vis = { level: config.visibility || 'private', public_stub: Boolean(config.publicStub), reason: 'Unpublished local research; imported for local cross-referencing only.' };
    const sid = `crrp:${ns}:statement`;
    const prov = (native, docs) => ({
      origin: { platform: config.platformName || 'Local research repository', native_id: native, retrieval: { method: 'file', adapter: 'research-records', adapter_version: '0.1' } },
      contributors: [{ kind: 'ai_agent', role: 'agent', name: 'research agent (model not recorded in source records)' }, { kind: 'human', role: 'operator', name: config.owner || 'repository owner' }],
      human_involvement: 'supervised',
      license: { spdx: config.license || 'NOASSERTION', redistribution: 'none', note: 'Private local research: never redistributed by this registry.' },
      retrieved_at: new Date().toISOString(),
    });
    const records = [];
    const st = config.statement;
    records.push({
      crrp: '0.1', type: 'statement', id: sid, title: st.title, statement_kind: 'open_problem',
      statement: { text: st.text, format: 'markdown+tex' }, summary: st.summary,
      identifiers: st.identifiers || [], subject: { keywords: st.keywords || [] },
      status: { value: st.status || 'open', reported_by: config.platformName, as_of: st.as_of },
      provenance: prov('README'), visibility: vis, tags: ['local'],
    });
    const cache = new Map();
    const load = (kind) => {
      const d = join(recDir, kind);
      if (!existsSync(d)) return [];
      return readdirSync(d).filter((f) => f.endsWith('.json')).sort().map((f) => {
        try { return JSON.parse(readFileSync(join(d, f), 'utf8')); } catch { return null; }
      }).filter(Boolean);
    };
    const messages = [];
    // approaches + reassessments
    for (const a of load('approaches')) {
      const docs = [...new Set([...(a.definition_documents || []), ...(a.evidence || [])])];
      const para = GENERIC.test(a.summary || '') ? firstParagraph(root, (a.definition_documents || [])[0], cache) : null;
      const isR = /^R\d+/.test(a.id);
      const disp = typeof a.current_disposition === 'string' ? a.current_disposition : a.current_disposition ? JSON.stringify(a.current_disposition) : '';
      const superseded = (a.superseded_by || []).length > 0 || /superseded/i.test(disp);
      const closed = /closed|exclu|shelved|abandon|historical_frontier/i.test(disp);
      const status = superseded ? 'superseded' : closed ? 'abandoned' : isR ? 'succeeded' : 'inconclusive';
      records.push({
        crrp: '0.1', type: 'process', id: `crrp:${ns}:${a.id}`, title: clip(a.title, 500),
        process_kind: isR ? 'reassessment' : 'approach', about: [sid],
        summary: clip(para || a.summary || a.title, 600),
        scope: { coverage: clip(a.scope?.coverage, 4000), restrictions: (a.scope?.restrictions || []).map((r) => clip(r, 2000)).filter(Boolean) },
        outcome: { status, reason: (status === 'abandoned' || status === 'superseded') ? clip(`Disposition: ${disp || 'superseded'}`, 4000) : undefined, ...(status === 'abandoned' ? { failure_mode: 'unknown' } : {}) },
        documents: docs.slice(0, 40).map((p) => ({ title: p.split('/').pop(), path: p })),
        links: [{ rel: 'about', target: sid }, ...((a.superseded_by || []).filter((x) => typeof x === 'string').map((x) => ({ rel: 'related', target: `crrp:${ns}:${x}`, note: 'superseded by' })))],
        provenance: prov(a.id), visibility: vis,
        ext: { 'cairn:classification': 'outcome mapped heuristically from current_disposition', 'local:disposition': disp || null },
      });
    }
    // experiments
    for (const e of load('experiments')) {
      const text = `${e.status?.outcome || ''} ${e.summary || ''}`;
      const neg = NEG_RE.test(text);
      const completed = e.status?.lifecycle === 'completed';
      records.push({
        crrp: '0.1', type: 'process', id: `crrp:${ns}:${e.id}`, title: clip(e.title, 500), process_kind: 'experiment', about: [sid],
        summary: clip(e.summary || e.title, 600),
        lesson: clip(e.duplication_guard, 600),
        scope: { coverage: clip(e.scope?.coverage, 4000), restrictions: (e.scope?.restrictions || []).map((r) => clip(r, 2000)).filter(Boolean), exhaustive: false },
        outcome: completed
          ? (neg ? { status: 'failed', reason: clip(e.status?.outcome || e.summary, 4000), failure_mode: /exhaust|all\b|complete/i.test(text) ? 'search_exhausted' : 'obstruction_proved', applicability: 'Only within the stated restrictions.' }
            : { status: 'succeeded', reason: clip(e.status?.outcome, 4000) })
          : { status: e.status?.lifecycle === 'conditional' ? 'blocked' : 'inconclusive', reason: clip(e.status?.outcome || 'not completed', 4000) },
        documents: (e.evidence || []).slice(0, 40).map((p) => ({ title: p.split('/').pop(), path: p })),
        links: [{ rel: 'about', target: sid }, ...((e.dependencies || []).filter((x) => typeof x === 'string').slice(0, 20).map((x) => ({ rel: 'depends_on', target: `crrp:${ns}:${x}` })))],
        provenance: prov(e.id), visibility: vis,
        ext: { 'cairn:classification': 'negative/positive outcome mapped heuristically from outcome text', 'local:verification': e.status?.verification || null },
      });
    }
    // claims -> evidence
    for (const c of load('claims')) {
      const v = verificationFor(c.status?.verification);
      records.push({
        crrp: '0.1', type: 'evidence', id: `crrp:${ns}:${c.id}`, title: clip(c.title, 500),
        claim: { text: clip(`${c.title}. ${GENERIC.test(c.summary || '') ? '' : c.summary || ''}`, 8000), about: [sid], polarity: 'partial', resolves_statement: false, scope: clip(c.scope?.coverage, 4000) },
        evidence_type: /computation|census|exhaustive|DDT/i.test(String(c.status?.verification)) ? 'computation' : 'written_proof',
        summary: clip(GENERIC.test(c.summary || '') ? c.title : c.summary, 600),
        verification: { status: v.status, reported_by: config.platformName, method: clip(c.verification_basis || v.note, 4000), independence: { level: v.status === 'independently_reproduced' ? 'same_team' : 'unknown', note: 'Independent checks were performed by separate agent runs within the same project.' } },
        limitations: [clip(c.verification_basis, 4000) || 'Not formally verified.'].filter(Boolean),
        links: [{ rel: 'about', target: sid }],
        provenance: prov(c.id), visibility: vis,
        ext: { 'local:verification': c.status?.verification || null, 'local:disposition': c.current_disposition || null },
      });
    }
    // curated loose ends (L*) -> open questions; historical H-* mentions are skipped by design
    for (const l of load('loose_ends').filter((x) => /^L\d+/.test(x.id))) {
      records.push({
        crrp: '0.1', type: 'process', id: `crrp:${ns}:${l.id}`, title: clip(l.title, 500), process_kind: 'open_question', about: [sid],
        summary: clip(l.summary, 600),
        scope: { coverage: clip(l.scope?.coverage, 4000) },
        outcome: { status: l.disposition === 'active' ? 'active' : 'inconclusive', reason: clip(l.disposition, 4000) },
        next_steps: l.next_action ? [{ text: clip(l.next_action, 4000), status: 'proposed' }] : undefined,
        links: [{ rel: 'about', target: sid }], provenance: prov(l.id), visibility: vis,
      });
    }
    // tasks -> next steps
    for (const t of load('tasks')) {
      const life = t.status?.lifecycle;
      records.push({
        crrp: '0.1', type: 'process', id: `crrp:${ns}:${t.id}`, title: clip(t.title, 500), process_kind: 'next_step', about: [sid],
        summary: clip(t.summary || t.title, 600),
        outcome: life === 'completed' ? { status: 'succeeded', reason: clip(t.status?.outcome, 4000) } : life === 'blocked' ? { status: 'blocked', reason: clip(t.status?.outcome || t.action || 'blocked', 4000) } : { status: 'planned' },
        links: [{ rel: 'about', target: sid }], provenance: prov(t.id), visibility: vis,
      });
    }
    messages.push({ level: 'info', message: 'Skipped: sources (literature index) and H-* historical loose-end mentions; see docs/INTEGRATIONS.md.' });
    return { records, complete: true, sourceVersion: null, messages };
  },
};
