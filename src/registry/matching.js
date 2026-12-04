// Deterministic, explainable statement matching and approach-overlap detection.
//
// Principles:
//  * Shared strong identifiers (same scheme + normalized value) are strong
//    evidence of identity, but still reported as a match with reasons, not merged.
//  * Text similarity can only produce a *possible* match (capped score), never a
//    confirmed one. Similar wording does not imply mathematical equivalence.
//  * Numbers and named parameters in statements are a hard signal: "dimension 8"
//    and "dimension 6" are different problems however similar the prose is.

const STOP = new Set(('a an the of for to in on is are be by with and or that this there does do exist exists ' +
  'any every all each some which what whether if then let such as at its it from into than at most least ' +
  'we us our can not no has have prove show find determine').split(' '));

// Map common TeX to words so "\\mathbb{F}_2^8" and "F_2^8" tokenize alike.
const TEX_WORDS = [
  [/\\mathbb\{F\}|\\mathbb F|\\F\b|GF\(/g, ' F '], [/\\mathbb\{Z\}/g, ' Z '], [/\\mathbb\{N\}/g, ' N '],
  [/\\mathbb\{R\}/g, ' R '], [/\\mathbb\{Q\}/g, ' Q '], [/\\mathbb\{C\}/g, ' C '],
  [/\\(?:operatorname|mathrm|text|mathbf|mathcal)\{([^}]*)\}/g, ' $1 '],
  [/\\(le|leq)\b/g, ' le '], [/\\(ge|geq)\b/g, ' ge '], [/\\(ne|neq)\b/g, ' ne '],
  [/\\(infty)\b/g, ' infinity '], [/\\([a-zA-Z]+)/g, ' $1 '],
];

export function normalizeText(s) {
  let t = String(s || '');
  for (const [re, rep] of TEX_WORDS) t = t.replace(re, rep);
  t = t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  t = t.replace(/[_^{}$\\]/g, ' ').replace(/[^a-z0-9.\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

export function tokens(s) {
  return normalizeText(s).split(' ').map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

// Numeric signature: the multiset of numbers mentioned (digits or small number words,
// "8-bit" -> 8). Used to block matches between statements about different parameters.
export function numericSignature(s) {
  const out = new Set();
  const norm = normalizeText(s);
  for (const m of norm.matchAll(/\b\d+(?:\.\d+)?\b/g)) out.add(m[0]);
  for (const w of norm.split(' ')) if (NUMBER_WORDS[w]) out.add(String(NUMBER_WORDS[w]));
  return out;
}

function jaccard(a, b) {
  if (!a.size && !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function bigrams(tok) {
  const s = new Set();
  for (let i = 0; i + 1 < tok.length; i++) s.add(tok[i] + ' ' + tok[i + 1]);
  return s;
}

export function normalizeIdentifier(scheme, value) {
  let v = String(value).trim();
  if (scheme === 'wikidata') v = v.toUpperCase().replace(/^.*\/(Q\d+)$/, '$1');
  else if (scheme === 'doi') v = v.toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
  else if (scheme === 'arxiv') v = v.toLowerCase().replace(/^arxiv:/, '').replace(/v\d+$/, '');
  else if (scheme === 'erdosproblems') v = v.replace(/^#/, '').replace(/^0+(\d)/, '$1');
  else v = v.toLowerCase();
  return v;
}

// Schemes that identify a mathematical *problem* (two records sharing one are
// very likely about the same statement). Bibliographic ids (doi, arxiv) only
// show that two records cite the same paper, so they are weak signals.
export const STRONG_SCHEMES = new Set(['wikidata', 'erdosproblems', 'formal-conjectures', 'palomar', 'lean', 'oeis', 'qed.bot', 'unsolvedmath', 'opg']);

export function statementText(rec) {
  const alts = (rec.alternative_formulations || []).map((a) => a.statement?.text || '').join(' ');
  return [rec.title, rec.statement?.text, alts].join(' ');
}

export function compareStatements(a, b) {
  const reasons = [];
  // 1. identifiers
  const idsA = new Map((a.identifiers || []).map((i) => [i.scheme + '|' + normalizeIdentifier(i.scheme, i.value), i]));
  let strongShared = 0, weakShared = 0;
  for (const i of b.identifiers || []) {
    const key = i.scheme + '|' + normalizeIdentifier(i.scheme, i.value);
    if (idsA.has(key)) {
      if (STRONG_SCHEMES.has(i.scheme)) { strongShared++; reasons.push(`shared identifier ${i.scheme}:${i.value}`); }
      else { weakShared++; reasons.push(`both cite ${i.scheme}:${i.value}`); }
    }
  }
  // 2. explicit links
  const linked = (a.links || []).some((l) => l.target === b.id && ['same_as', 'possibly_same_as'].includes(l.rel)) ||
    (b.links || []).some((l) => l.target === a.id && ['same_as', 'possibly_same_as'].includes(l.rel));
  if (linked) reasons.push('a source declares the records the same');

  // 3. text
  const ta = tokens(statementText(a)), tb = tokens(statementText(b));
  const uni = jaccard(new Set(ta), new Set(tb));
  const bi = jaccard(bigrams(ta), bigrams(tb));
  const kwA = new Set((a.subject?.keywords || []).map((k) => normalizeText(k)));
  const kwB = new Set((b.subject?.keywords || []).map((k) => normalizeText(k)));
  const kw = jaccard(kwA, kwB);
  let text = 0.55 * uni + 0.3 * bi + 0.15 * kw;
  const na = numericSignature(statementText(a)), nb = numericSignature(statementText(b));
  let numericConflict = false;
  if (na.size && nb.size) {
    const overlap = [...na].filter((x) => nb.has(x)).length;
    if (overlap === 0) { numericConflict = true; text *= 0.35; reasons.push(`different numeric parameters (${[...na].join(',')} vs ${[...nb].join(',')})`); }
    else if (overlap < Math.min(na.size, nb.size)) { text *= 0.8; reasons.push('partially different numeric parameters'); }
  }
  if (text > 0.12) reasons.push(`text similarity ${text.toFixed(2)} (unigram ${uni.toFixed(2)}, bigram ${bi.toFixed(2)})`);

  let score, method;
  if (strongShared > 0) { score = numericConflict ? 0.6 : 0.95; method = 'identifier'; }
  else if (linked) { score = 0.9; method = 'declared'; }
  else { score = Math.min(0.7, text * 1.2 + (weakShared ? 0.1 : 0)); method = 'text'; }
  return { score: Number(score.toFixed(3)), method, reasons, numericConflict };
}

export function matchLabel(score, method) {
  if (method === 'identifier' && score >= 0.9) return 'same problem (shared identifier)';
  if (method === 'declared') return 'declared equivalent by a source';
  if (score >= 0.5) return 'possibly the same problem';
  if (score >= 0.3) return 'related wording';
  return 'unrelated';
}

// Overlap between process records (approaches) across sources: technique tags
// and text. Reported as "possible overlap"; never used to hide a record.
export function compareApproaches(a, b) {
  const tA = new Set(a.method?.techniques || []), tB = new Set(b.method?.techniques || []);
  const tech = jaccard(tA, tB);
  const txtA = tokens([a.title, a.summary, a.method?.description].join(' '));
  const txtB = tokens([b.title, b.summary, b.method?.description].join(' '));
  const txt = 0.6 * jaccard(new Set(txtA), new Set(txtB)) + 0.4 * jaccard(bigrams(txtA), bigrams(txtB));
  const score = Math.min(0.9, 0.5 * tech + 0.8 * txt);
  const shared = [...tA].filter((x) => tB.has(x));
  return { score: Number(score.toFixed(3)), sharedTechniques: shared };
}
