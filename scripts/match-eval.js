// Text-matching safety check on a labelled set (public records only, read-only).
// Ground truth: erdosproblems and formal-conjectures statements share an `erdosproblems`
// identifier when they are the same problem. We strip identifiers and links, score every
// cross-source pair on text alone, and count proposals at the UI thresholds.
// Note: both sources publish boilerplate text (the statement is linked, or lives in a Lean
// file), so this measures false proposals caused by templated wording, not real text recall.
// Usage: node scripts/match-eval.js [--db data/cairn.db]
import { Registry } from '../src/registry/registry.js';
import { compareStatements } from '../src/registry/matching.js';

const i = process.argv.indexOf('--db');
const reg = new Registry({ path: i > 0 ? process.argv[i + 1] : 'data/cairn.db' });
const load = (src) => reg.db.prepare("SELECT record_json FROM records WHERE source_id=? AND type='statement' AND visibility='public' AND removed_at IS NULL").all(src)
  .map((r) => JSON.parse(r.record_json))
  .map((r) => ({ num: (r.identifiers || []).find((x) => x.scheme === 'erdosproblems')?.value, rec: { ...r, identifiers: [], links: [] } }))
  .filter((x) => x.num);
const A = load('erdosproblems'), B = load('formal-conjectures');
const t0 = Date.now();
const counts = { pairs: 0, truePairs: 0, ge50: { tp: 0, fp: 0 }, ge30: { tp: 0, fp: 0 } };
let maxFalse = 0, maxTrue = 0;
for (const a of A) for (const b of B) {
  const same = String(a.num) === String(b.num);
  const { score } = compareStatements(a.rec, b.rec);
  counts.pairs++; if (same) { counts.truePairs++; maxTrue = Math.max(maxTrue, score); } else maxFalse = Math.max(maxFalse, score);
  for (const [k, t] of [['ge50', 0.5], ['ge30', 0.3]]) if (score >= t) counts[k][same ? 'tp' : 'fp']++;
}
console.log(JSON.stringify({ sources: ['erdosproblems', 'formal-conjectures'], a: A.length, b: B.length, ...counts,
  max_score_different_problems: maxFalse, max_score_same_problem: maxTrue, ms: Date.now() - t0 }, null, 2));
reg.db.close?.();
