// formalization.yaml (mathlib-initiative, v0.4): repo-root metadata that a
// formalization project publishes about itself. Cairn reads it read-only and maps:
//   alignment.statements[]   → statement records with formalizations[] (Lean declaration, module, repo)
//   status.main_results[]    → evidence (formal_proof). "formally_verified (as reported)" only when the
//                              project reports no sorry, no sorryAx and a comparator config; otherwise the
//                              status follows review.status (agent-reviewed → ai_reviewed, …)
//   automation.methods[]     → one process record (how it was produced: models, framework, cost)
// Nothing is compiled or checked locally; every status is "as reported by the project".
import { HttpClient, clip, slugify } from './http.js';
import { parseYaml } from './yaml-lite.js';

const REVIEW = { unchecked: 'unverified', 'agent-reviewed': 'ai_reviewed', 'self-assessed': 'self_reported', 'peer-reviewed': 'human_reviewed', 'author-verified': 'self_reported' };
const arr = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (v == null ? '' : String(v)).trim();

export function mapFormalization(doc, config = {}) {
  const ns = config.namespace || 'formalization-yaml.example';
  const name = txt(doc?.project?.name) || config.name || 'formalization project';
  const repoUrl = config.repo ? `https://github.com/${config.repo}` : config.repositoryUrl;
  const fileUrl = (p) => (config.repo && config.commit && p ? `https://github.com/${config.repo}/blob/${config.commit}/${p}` : undefined);
  const lic = txt(doc?.project?.license);
  const license = /^[A-Za-z0-9.+-]+( (AND|OR|WITH) [A-Za-z0-9.+-]+)*$/.test(lic)
    ? { spdx: lic, redistribution: config.redistribution || 'full', note: 'License declared in formalization.yaml (project.license).' }
    : { spdx: 'NOASSERTION', redistribution: 'metadata_only', note: 'No parseable license in formalization.yaml.' };
  const tags = ['formalization', ...(config.tags || [])];
  const visibility = { level: config.visibility || 'public' };
  const authors = arr(doc?.project?.authors).map((a) => ({ name: txt(a).slice(0, 200), kind: 'human', role: 'author' })).filter((c) => c.name);
  const provenance = (nativeId, extraContributors = []) => ({
    origin: { platform: `${name} (formalization.yaml)`, platform_url: repoUrl, record_url: fileUrl('formalization.yaml'), native_id: nativeId, native_version: config.commit || undefined,
      retrieval: { method: config.repo ? 'git' : 'file', adapter: 'formalization-yaml', adapter_version: '0.1' } },
    contributors: [...authors, ...extraContributors].length ? [...authors, ...extraContributors] : [{ name, kind: 'unknown', role: 'author' }],
    human_involvement: 'unknown',
    license,
    retrieved_at: new Date().toISOString(),
  });
  const reported = `${name} formalization.yaml (as reported)`;
  const msc = arr(doc?.classification?.msc2020).map(String).filter((x) => /^\d{2}[A-Z-]\d{2}$|^\d{2}[A-Z]xx$|^\d{2}-XX$/.test(x));
  const divergences = txt(doc?.fidelity?.divergences);
  const records = [];
  const messages = [];
  const byDecl = new Map();

  for (const st of arr(doc?.alignment?.statements)) {
    const decl = txt(st.lean);
    const source = txt(st.source);
    if (!source && !decl) continue;
    const id = `crrp:${ns}:${slugify(decl || source, 120)}`;
    byDecl.set(decl, id);
    const proved = txt(st.status) === 'proved';
    records.push({
      crrp: '0.1', type: 'statement', id, title: clip(source || decl, 300),
      statement_kind: 'theorem',
      statement: { text: clip(source || `Lean declaration ${decl}`, 4000), format: 'text' },
      summary: clip(`Formalized in ${name}${decl ? ` as ${decl}` : ''}. Alignment status: ${txt(st.status) || 'unknown'}.${txt(st.note) ? ' ' + txt(st.note) : ''}`, 600),
      formalizations: decl ? [{ system: 'lean4', declaration: decl, module: txt(st.module) || undefined,
        repository: repoUrl ? { url: repoUrl, commit: config.commit || undefined, path: txt(st.module) || undefined } : undefined,
        fidelity: divergences ? 'variant' : 'faithful_claimed' }] : [],
      subject: { msc2020: msc, keywords: arr(doc?.classification?.arxiv).map(String) },
      ...(proved ? { status: { value: 'proved', reported_by: reported, note: 'alignment status "proved" in formalization.yaml; not checked by Cairn' } } : {}),
      references: arr(doc?.sources).map((s) => ({ citation: clip(`${txt(s.title)}${txt(s.location) ? ', ' + txt(s.location) : ''}`, 1000), url: /^https:\/\//.test(txt(s.id)) ? txt(s.id) : undefined })).filter((r) => r.citation),
      provenance: provenance(decl || source), visibility, tags,
      ext: divergences ? { 'cairn:fidelity': { divergences: clip(divergences, 2000) } } : undefined,
    });
  }

  const reviewStatus = txt(doc?.review?.status);
  for (const r of arr(doc?.status?.main_results)) {
    const decl = txt(r.declaration);
    const about = byDecl.get(decl);
    if (!about) { messages.push(`main result ${decl || '?'} has no alignment entry; skipped`); continue; }
    const axioms = arr(r.axioms).map(String);
    const sorries = Number(r.sorry_count) || 0;
    const complete = sorries === 0 && !axioms.includes('sorryAx');
    const checked = complete && txt(r.comparator_config);
    const status = checked ? 'formally_verified' : (REVIEW[reviewStatus] || 'unverified');
    records.push({
      crrp: '0.1', type: 'evidence', id: `crrp:${ns}:proof/${slugify(decl, 120)}`, title: `Lean proof of ${decl}`,
      claim: { text: `${decl} formally proves the aligned source statement${complete ? '' : ' (incomplete: sorry remains)'}.`, about: [about], polarity: complete ? 'supports' : 'partial', resolves_statement: Boolean(complete) },
      evidence_type: 'formal_proof',
      summary: clip(`Main result of ${name}: ${decl} in ${txt(r.file) || '?'}; sorry count ${sorries}; axioms ${axioms.join(', ') || 'not listed'}.`, 600),
      verification: {
        status, reported_by: reported,
        method: checked ? `Comparator configuration ${txt(r.comparator_config)} reported in formalization.yaml; Cairn did not run it.` : `Review status in formalization.yaml: ${reviewStatus || 'not given'}.`,
        environment: { system: 'lean4', axioms },
        verifiers: arr(doc?.review?.reviewers).map((v) => ({ name: txt(v).slice(0, 200), kind: /model|agent|gpt|claude|gemini/i.test(txt(v)) ? 'ai_agent' : 'unknown', role: 'reviewer' })).filter((v) => v.name),
        external_grade: reviewStatus ? [{ scheme: 'formalization.yaml review.status', value: reviewStatus }] : undefined,
      },
      artifacts: txt(r.file) ? [{ title: 'Lean file', path: txt(r.file), url: fileUrl(txt(r.file)) }] : [],
      limitations: [
        ...(complete ? [] : [`${sorries} sorry remain${axioms.includes('sorryAx') ? ' (sorryAx in axioms)' : ''}; this is not a complete proof.`]),
        ...(divergences ? [`Fidelity: ${clip(divergences, 500)}`] : []),
      ],
      provenance: provenance(`main_results:${decl}`), visibility, tags,
    });
  }

  const methods = arr(doc?.automation?.methods);
  const statementIds = [...byDecl.values()];
  if (methods.length && statementIds.length) {
    const models = [...new Set(methods.flatMap((m) => arr(m.models).map(String)))];
    const totalSorry = Number(doc?.status?.sorry_count) || 0;
    records.push({
      crrp: '0.1', type: 'process', id: `crrp:${ns}:production`, title: `How ${name} was produced`,
      process_kind: 'attempt', about: statementIds,
      summary: clip(methods.map((m) => `${txt(m.method) || 'unknown'}${arr(m.models).length ? ' (' + arr(m.models).join(', ') + ')' : ''}${txt(m.framework) ? ' via ' + txt(m.framework) : ''}`).join('; ') + '.', 600),
      method: { description: clip(methods.map((m) => [txt(m.tool_setup), txt(m.prompting_notes)].filter(Boolean).join(' ')).filter(Boolean).join(' | '), 4000) || undefined, techniques: [...new Set(methods.map((m) => txt(m.method)).filter(Boolean))] },
      scope: { coverage: clip(txt(doc?.status?.scope), 2000) || undefined },
      outcome: totalSorry === 0 ? { status: 'succeeded' } : { status: 'partial', reason: `${totalSorry} sorry remain in the project (as reported).` },
      resources: { note: clip(methods.map((m) => [txt(m.cost?.wall_time), txt(m.cost?.spend_usd), txt(m.cost?.hardware)].filter(Boolean).join(', ')).filter(Boolean).join(' | ') || txt(doc?.automation?.spend_usd), 2000) || undefined },
      provenance: provenance('automation', models.map((m) => ({ name: m.slice(0, 200), kind: 'ai_agent', role: 'agent', model: { name: m.slice(0, 200) } }))),
      visibility, tags,
    });
  }
  return { records, messages };
}

export default {
  name: 'formalization-yaml',
  description: 'formalization.yaml (v0.4) metadata of a Lean formalization project (read-only).',
  async fetch(config, { mode = 'fixture' } = {}) {
    const http = new HttpClient({ adapter: 'formalization-yaml', mode, allowHosts: ['raw.githubusercontent.com'] });
    const url = `https://raw.githubusercontent.com/${config.repo}/${config.commit || 'main'}/formalization.yaml`;
    const doc = parseYaml(await http.getText(url, config.fixture || 'formalization.yaml'));
    const { records, messages } = mapFormalization(doc, config);
    return { records, complete: true, sourceVersion: config.commit || null, messages };
  },
};
