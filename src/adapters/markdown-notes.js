// Local folder of Markdown research notes (e.g. the local Erdős research folders).
// Each selected Markdown file becomes a process record whose summary is its
// first paragraph; the folder declares which problem it is about (identifiers
// in the source config). Private by default. Files are read as data only.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { clip } from './http.js';

const MAX_FILES = 400;

function walk(dir, root, out, depth = 0) {
  if (depth > 4) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || ['node_modules', 'tmp', 'release', '.venv'].includes(e.name) || e.isSymbolicLink()) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, root, out, depth + 1);
    else if (e.name.endsWith('.md') && out.length < MAX_FILES) out.push(relative(root, p).replace(/\\/g, '/'));
  }
}

function parseNote(text) {
  const title = (text.match(/^#\s+(.+)$/m) || [])[1];
  const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('#') && !x.startsWith('|') && !x.startsWith('```') && !x.startsWith('<!--'));
  return { title, first: paras[0]?.replace(/\s+/g, ' '), body: text };
}

function classify(rel, text) {
  const l = rel.toLowerCase();
  if (/status|external-status/.test(l)) return 'literature_review';
  if (/plan|queue|decision|next/.test(l)) return 'next_step';
  if (/progress|phase|attack/.test(l)) return 'attempt';
  if (/verif|proof/.test(l)) return 'finding';
  if (/\bopen question|todo/i.test(text.slice(0, 500))) return 'open_question';
  return 'attempt';
}

export default {
  name: 'markdown-notes',
  description: 'Local folder of Markdown research notes, mapped to process records about one declared problem. Private by default.',
  async fetch(config) {
    const root = resolve(config.path);
    if (!existsSync(root)) throw new Error(`folder not found: ${root}`);
    const ns = config.namespace;
    if (!/^local\.[a-z0-9-]+$/.test(ns)) throw new Error('namespace must look like local.<name>');
    const vis = { level: config.visibility || 'private', public_stub: Boolean(config.publicStub) };
    const prov = (native) => ({
      origin: { platform: config.platformName || 'Local research notes', native_id: native, retrieval: { method: 'file', adapter: 'markdown-notes', adapter_version: '0.1' } },
      contributors: [{ kind: 'unknown', role: 'author', name: config.owner || 'repository owner' }],
      human_involvement: 'unknown',
      license: { spdx: config.license || 'NOASSERTION', redistribution: 'none' },
      retrieved_at: new Date().toISOString(),
    });
    const sid = `crrp:${ns}:statement`;
    const st = config.statement;
    const records = [{
      crrp: '0.1', type: 'statement', id: sid, title: st.title, statement_kind: 'open_problem',
      statement: { text: st.text, format: 'markdown+tex' }, summary: st.summary, identifiers: st.identifiers || [],
      subject: { keywords: st.keywords || [] }, status: { value: st.status || 'unknown', reported_by: config.platformName },
      provenance: prov('folder'), visibility: vis, tags: ['local'],
    }];
    const files = [];
    walk(root, root, files);
    const include = config.include ? new RegExp(config.include) : null;
    for (const rel of files.sort()) {
      if (include && !include.test(rel)) continue;
      if (/^(AGENTS|CLAUDE|LICENSE)\.md$/i.test(rel.split('/').pop())) continue;
      const p = join(root, rel);
      if (statSync(p).size > 1_000_000) continue;
      const n = parseNote(readFileSync(p, 'utf8'));
      if (!n.first) continue;
      const kind = classify(rel, n.body);
      const neg = /\b(fail|dead end|does not work|abandon|refut|counterexample to our)/i.test(n.body.slice(0, 3000));
      records.push({
        crrp: '0.1', type: 'process', id: `crrp:${ns}:${rel.replace(/[^A-Za-z0-9._~/-]/g, '-')}`,
        title: clip(n.title || rel, 500), process_kind: kind, about: [sid],
        summary: clip(n.first, 600),
        outcome: { status: kind === 'next_step' ? 'planned' : neg ? 'inconclusive' : 'inconclusive', reason: neg ? 'Note mentions failed or abandoned work; read the note for scope.' : undefined },
        documents: [{ title: rel, path: rel }],
        links: [{ rel: 'about', target: sid }], provenance: prov(rel), visibility: vis,
        ext: { 'cairn:classification': 'process kind inferred from file name; outcome not machine-readable in plain notes' },
      });
    }
    return { records, complete: true, sourceVersion: null, messages: [] };
  },
};
