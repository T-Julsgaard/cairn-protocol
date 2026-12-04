// google-deepmind/formal-conjectures (Apache-2.0): Lean 4 statements of open
// conjectures. Reads the project's published data/conjectures.json index.
// One statement record per Lean module (problem); each theorem in the module
// becomes a formalization entry. Linked formal proofs become evidence records
// whose verification is REPORTED by formal-conjectures (Cairn runs no prover).
import { HttpClient, clip } from './http.js';

const URL_INDEX = 'https://google-deepmind.github.io/formal-conjectures/data/conjectures.json';

function moduleKey(c) { return (c.displayModule || c.module).replace(/^FormalConjectures\./, ''); }

function statusFor(cats) {
  if (cats.includes('research open')) return 'open';
  if (cats.includes('research solved')) return 'solved';
  return 'unknown';
}

export default {
  name: 'formal-conjectures',
  description: 'Lean formalizations of open problems from google-deepmind/formal-conjectures (read-only).',
  async fetch(config, { mode = 'fixture' } = {}) {
    const http = new HttpClient({ adapter: 'formal-conjectures', mode, allowHosts: ['google-deepmind.github.io'] });
    const data = await http.getJson(URL_INDEX, 'conjectures.json');
    const collections = config.collections ? new Set(config.collections) : null;
    const byModule = new Map();
    for (const c of data.conjectures || []) {
      if (collections && !collections.has(c.collection)) continue;
      const k = moduleKey(c);
      if (!byModule.has(k)) byModule.set(k, []);
      byModule.get(k).push(c);
    }
    const records = [];
    const commit = config.sourceVersion;
    const prov = (url, native) => ({
      origin: { platform: 'Formal Conjectures (Google DeepMind)', platform_url: 'https://github.com/google-deepmind/formal-conjectures', record_url: url, native_id: native, native_version: commit || undefined, retrieval: { method: 'dataset', adapter: 'formal-conjectures', adapter_version: '0.1' } },
      contributors: [{ name: 'formal-conjectures contributors', kind: 'organization', role: 'author' }],
      license: { spdx: 'Apache-2.0', url: 'https://github.com/google-deepmind/formal-conjectures/blob/main/LICENSE', redistribution: 'full' },
      repository: { url: 'https://github.com/google-deepmind/formal-conjectures', ...(commit ? { commit } : {}) },
      retrieved_at: new Date().toISOString(),
    });
    for (const [mod, items] of byModule) {
      const research = items.filter((c) => c.category?.startsWith('research'));
      if (!research.length) continue;
      const main = research.find((c) => /\.erdos_\d+$/.test(c.theorem)) || research[0];
      const erdos = mod.match(/^ErdosProblems\.(\d+)$/);
      const id = `crrp:formal-conjectures:${mod}`;
      const identifiers = [{ scheme: 'formal-conjectures', value: main.theorem, url: main.githubUrl }];
      if (erdos) identifiers.push({ scheme: 'erdosproblems', value: erdos[1], url: `https://www.erdosproblems.com/${erdos[1]}` });
      const cats = [...new Set(research.map((c) => c.category))];
      records.push({
        crrp: '0.1', type: 'statement', id,
        title: erdos ? `Erdős Problem #${erdos[1]} (Lean formalization)` : `${main.collection}: ${mod}`,
        statement_kind: cats.includes('research open') ? 'conjecture' : 'theorem',
        statement: { text: `Lean 4 formal statement \`${main.theorem}\` in ${main.githubPath} (${main.collection}). The Lean source is the authoritative statement; see the linked file.`, format: 'markdown' },
        summary: clip(`${research.length} research-level Lean statement(s) in module ${mod}: ${research.map((c) => `${c.theorem} [${c.category}]`).join('; ')}`, 600),
        identifiers,
        formalizations: research.map((c) => ({ system: 'lean4', declaration: c.theorem, module: c.module, repository: { url: 'https://github.com/google-deepmind/formal-conjectures', path: c.githubPath, ...(commit ? { commit } : {}) }, fidelity: 'faithful_claimed', url: c.githubUrl })),
        subject: { msc2020: [...new Set(items.flatMap((c) => (c.subjects || []).map((s) => s.code)).filter((x) => /^\d{2}$/.test(x)))], keywords: [...new Set(items.flatMap((c) => (c.subjects || []).map((s) => s.name)))].slice(0, 10) },
        status: { value: statusFor([main.category]), reported_by: 'formal-conjectures @[category] attribute', note: `main theorem category: ${main.category}` },
        provenance: prov(main.githubUrl, main.theorem),
        visibility: { level: 'public' },
        tags: ['formal-conjectures', 'lean4'],
      });
      for (const c of research.filter((x) => x.hasFormalProof)) {
        (c.formalProofs || []).forEach((p, i) => {
          const pal = (p.link || '').match(/PALOMAR-\d{4}-\d{2}-\d{2}-\d+/);
          records.push({
            crrp: '0.1', type: 'evidence', id: `crrp:formal-conjectures:${mod}/proof/${c.theorem}/${i}`,
            title: `Formal proof linked for ${c.theorem}`,
            claim: { text: `The Lean statement ${c.theorem} (${c.category}) has a formal proof.`, about: [id], polarity: 'supports', resolves_statement: c === main && c.category === 'research solved', scope: (p.conditions || []).length ? `Conditions: ${p.conditions.join('; ')}` : 'As stated in the Lean declaration.' },
            evidence_type: 'formal_proof',
            summary: clip(`formal-conjectures links a ${p.kind || 'formal'} proof: ${p.link}`, 600),
            verification: {
              status: 'formally_verified',
              reported_by: 'formal-conjectures (@[formal_proof] link); not re-checked by Cairn',
              environment: { system: p.kind || 'lean4' },
              method: 'Proof checked by the Lean kernel in the linked project, as reported by the source. Cairn does not run provers.',
              ...(pal ? { external_grade: [{ scheme: 'palomar', value: pal[0] }] } : {}),
            },
            artifacts: [{ title: 'Linked formal proof', url: p.link }],
            limitations: ['Verification status is as reported by formal-conjectures; the statement-to-informal fidelity is a separate question.'],
            provenance: prov(c.githubUrl, c.theorem),
            visibility: { level: 'public' },
            links: [{ rel: 'about', target: id }],
          });
        });
      }
    }
    return { records, complete: !collections || true, sourceVersion: commit || null, messages: [] };
  },
};
