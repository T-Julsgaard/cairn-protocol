// conjecture-search-template (human-ai-mathematics): a per-conjecture research
// repository with a claim ledger (research/program/ledger.yaml) and a route
// portfolio (research/program/portfolio.yaml). Format: SPECIFICATION.md,
// "Formats → Ledger / Portfolio" in that repository.
//
// Mapping (see PROTOCOL.md §10):
//   ledger node                → statement (status as recorded in the ledger)
//   node.proofs[]              → evidence (written_proof, self_reported; review files listed, not graded)
//   node.refuted_by[]          → evidence (refutes) + link
//   depends_on/bounded_by/assumes → links of the same name
//   portfolio approach         → process(approach): state active|blocked|closed,
//                                blocker → reason/link, reopen_if → revisit_if, next → next_steps
// Statement texts live in the project's modules/*.md and are not copied; records
// carry ids, statuses, edges and route objectives only.
import { HttpClient, clip } from './http.js';
import { parseYaml } from './yaml-lite.js';

const STATUS = { open: 'open', proved: 'proved', refuted: 'disproved' };
const KIND = { conj: 'conjecture', prop: 'theorem', thm: 'theorem', lem: 'lemma', cor: 'theorem', def: 'definition', prf: 'definition', q: 'question' };

function kindOf(nodeId) {
  return KIND[String(nodeId).split(':')[0]] || 'other';
}

function localId(s) {
  return String(s).replace(/[^A-Za-z0-9._~:/+-]/g, '-').slice(0, 200);
}

export function mapTemplate({ ledger, portfolio }, config = {}) {
  const ns = config.namespace || 'conjecture-search-template.example';
  const platform = config.platformName || 'conjecture-search-template';
  const repoUrl = config.repo ? `https://github.com/${config.repo}` : undefined;
  const fileUrl = (p) => (config.repo && config.commit ? `https://github.com/${config.repo}/blob/${config.commit}/${config.root ? config.root + '/' : ''}${p}` : undefined);
  const visibility = { level: config.visibility || 'public' };
  const license = config.license || { spdx: 'NOASSERTION', redistribution: 'metadata_only', note: 'No license confirmed for the source repository; only ids, statuses, edges and route objectives are indexed.' };
  const provenance = (nativeId, path) => ({
    origin: { platform, platform_url: repoUrl, record_url: fileUrl(path), native_id: nativeId, native_version: config.commit || undefined,
      retrieval: { method: config.repo ? 'git' : 'file', adapter: 'conjecture-search-template', adapter_version: '0.1' } },
    contributors: [{ name: config.maintainer || 'conjecture-search-template project', kind: 'unknown', role: 'author' }],
    human_involvement: 'unknown',
    license,
    retrieved_at: new Date().toISOString(),
  });
  const sid = (nodeId) => `crrp:${ns}:${localId(nodeId)}`;
  const nodes = Array.isArray(ledger?.nodes) ? ledger.nodes.filter((n) => n && n.id) : [];
  const nodeIds = new Set(nodes.map((n) => String(n.id)));
  const tags = ['conjecture-search-template', ...(config.tags || [])];
  const records = [];
  const messages = [];

  for (const n of nodes) {
    const id = String(n.id);
    const links = [];
    for (const [field, rel] of [['depends_on', 'depends_on'], ['bounded_by', 'bounded_by'], ['assumes', 'assumes']]) {
      for (const t of n[field] || []) if (nodeIds.has(String(t))) links.push({ rel, target: sid(t), note: `ledger ${field}` });
    }
    const value = STATUS[n.status];
    const status = value ? { value, reported_by: `${platform} ledger`, note: `ledger status: ${n.status} (the ledger records what is established in this project, not what is expected)` } : undefined;
    records.push({
      crrp: '0.1', type: 'statement', id: sid(id), title: `${config.titlePrefix || 'Ledger node'} ${id}`,
      statement_kind: kindOf(id),
      statement: { text: `Ledger node ${id}. Its statement is in the project's modules/*.md under ":label: ${id}" and is not copied here.`, format: 'text' },
      summary: clip(`Status ${n.status || 'unknown'} in the ${platform} ledger.${(n.bounded_by || []).length ? ` Bounded by ${n.bounded_by.join(', ')}.` : ''}${(n.references || []).length ? ` Imported from the literature: ${n.references.join(', ')}.` : ''}`, 600),
      identifiers: [{ scheme: 'x-cst-node', value: id }],
      ...(status ? { status } : {}),
      references: (n.references || []).map((k) => ({ citation: `BibTeX key ${k} (references.bib)` })),
      provenance: provenance(id, 'research/program/ledger.yaml'), visibility, links, tags,
      ext: { 'cairn:mapping': { from: 'conjecture-search-template ledger node', defined: n.status === 'defined' || undefined } },
    });
    for (const [i, p] of (n.proofs || []).entries()) {
      records.push({
        crrp: '0.1', type: 'evidence', id: sid(`${id}/proof-${i + 1}`), title: `Proof record for ${id}`,
        claim: { text: `${id} is proved (proof artifact ${p.artifact || 'unnamed'}).`, about: [sid(id)], polarity: 'supports', resolves_statement: true },
        evidence_type: 'written_proof',
        summary: clip(`Proof artifact ${p.artifact || '?'}${p.review ? `, review ${p.review}` : ''}, as listed in the ledger.`, 600),
        verification: { status: 'self_reported', method: p.review ? `Project review file: ${p.review}. Cairn does not grade it.` : 'No review listed.', reported_by: `${platform} ledger` },
        artifacts: [p.artifact && { title: 'proof artifact', path: String(p.artifact), url: fileUrl(p.artifact) }, p.review && { title: 'review', path: String(p.review), url: fileUrl(p.review) }].filter(Boolean),
        provenance: provenance(`${id}#proofs[${i}]`, 'research/program/ledger.yaml'), visibility, tags,
      });
    }
    for (const r of n.refuted_by || []) {
      records.push({
        crrp: '0.1', type: 'evidence', id: sid(`${id}/refuted-by/${localId(r)}`), title: `${id} refuted by ${r}`,
        claim: { text: `${id} is refuted by the proved node ${r}.`, about: [sid(id)], polarity: 'refutes', resolves_statement: true },
        evidence_type: 'counterexample',
        summary: clip(`The ledger records ${id} as refuted, naming ${r} as its proved refuter.`, 600),
        verification: { status: 'self_reported', method: `Refuter ${r} is recorded as proved in the same ledger; see its proof record.`, reported_by: `${platform} ledger` },
        links: nodeIds.has(String(r)) ? [{ rel: 'derived_from', target: sid(r), note: 'proved refuter' }] : [],
        provenance: provenance(`${id}#refuted_by:${r}`, 'research/program/ledger.yaml'), visibility, tags,
      });
    }
  }

  const target = config.target ? sid(config.target) : null;
  for (const a of (Array.isArray(portfolio?.approaches) ? portfolio.approaches : [])) {
    if (!a || !a.id) continue;
    const mentioned = [...nodeIds].filter((x) => String(a.objective || '').includes(x)).map(sid);
    const about = [...new Set([target, ...mentioned].filter(Boolean))];
    if (!about.length) { messages.push(`skipped approach ${a.id}: no target statement (set config.target)`); continue; }
    const state = String(a.state || 'active');
    const blockerIsNode = a.blocker && nodeIds.has(String(a.blocker));
    const outcome = state === 'blocked'
      ? { status: 'blocked', reason: `Blocked by ${a.blocker || 'an unnamed blocker'}.`, revisit_if: a.reopen_if || undefined }
      : state === 'closed'
        ? { status: 'abandoned', reason: 'Route closed in the portfolio (objective finished or abandoned; the template does not record which, and closing a route says nothing about the target).', failure_mode: 'unknown', revisit_if: a.reopen_if || undefined }
        : { status: 'active' };
    records.push({
      crrp: '0.1', type: 'process', id: sid(a.id), title: `Route ${a.id}`,
      process_kind: 'approach', about,
      summary: clip(a.objective || `Route ${a.id}`, 600),
      method: { description: clip(a.objective || '', 2000) || undefined },
      outcome,
      next_steps: a.next ? [{ text: clip(a.next, 1000), status: 'proposed' }] : [],
      links: blockerIsNode ? [{ rel: 'depends_on', target: sid(a.blocker), note: 'portfolio blocker' }] : [],
      provenance: provenance(a.id, 'research/program/portfolio.yaml'), visibility, tags,
      ext: { 'cairn:mapping': { from: 'conjecture-search-template portfolio approach', state, blocker: a.blocker || undefined, heuristic: state === 'closed' ? 'closed → abandoned' : undefined } },
    });
  }
  return { records, messages };
}

export default {
  name: 'conjecture-search-template',
  description: 'Claim ledger and route portfolio of a conjecture-search-template repository (read-only).',
  async fetch(config, { mode = 'fixture' } = {}) {
    const http = new HttpClient({ adapter: 'conjecture-search-template', mode, allowHosts: ['raw.githubusercontent.com'] });
    const base = `https://raw.githubusercontent.com/${config.repo}/${config.commit || 'main'}/${config.root ? config.root + '/' : ''}research/program`;
    const ledger = parseYaml(await http.getText(`${base}/ledger.yaml`, 'ledger.yaml'));
    let portfolio = null;
    try { portfolio = parseYaml(await http.getText(`${base}/portfolio.yaml`, 'portfolio.yaml')); } catch (e) { portfolio = null; }
    const { records, messages } = mapTemplate({ ledger, portfolio }, config);
    return { records, complete: true, sourceVersion: config.commit || null, messages: [...messages, ...(portfolio ? [] : ['no portfolio.yaml'])] };
  },
};
