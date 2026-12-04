// CRRP protocol: schema loading, record validation and semantic rules that
// JSON Schema alone cannot express.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { SchemaRegistry } from './jsonschema.js';
import { contentHash } from './canonical.js';

export const CRRP_VERSION = '0.1';
export const RECORD_TYPES = ['statement', 'process', 'evidence'];

const here = dirname(fileURLToPath(import.meta.url));
export const SCHEMA_DIR = join(here, '..', '..', 'protocol', 'schemas');

let registry;
export function schemas() {
  if (registry) return registry;
  registry = new SchemaRegistry();
  for (const f of readdirSync(SCHEMA_DIR).filter((f) => f.endsWith('.schema.json'))) {
    registry.add(JSON.parse(readFileSync(join(SCHEMA_DIR, f), 'utf8')));
  }
  return registry;
}

export function schemaIdFor(type) {
  return `urn:crrp:0.1:${type}`;
}

// Semantic rules. Each returns {level: 'error'|'warning', path, message}.
function semanticChecks(r) {
  const out = [];
  const add = (level, path, message) => out.push({ level, path, message });
  if (r.crrp && r.crrp !== CRRP_VERSION) {
    const [maj, min] = r.crrp.split('.').map(Number);
    const [cmaj, cmin] = CRRP_VERSION.split('.').map(Number);
    if (maj !== cmaj) add('error', '/crrp', `unsupported major version ${r.crrp}`);
    else if (min > cmin) add('warning', '/crrp', `record targets newer minor version ${r.crrp}; unknown fields will be ignored`);
  }
  if (r.content_hash) {
    const h = contentHash(r);
    if (h !== r.content_hash) add('error', '/content_hash', `content_hash mismatch (computed ${h})`);
  }
  const vis = r.visibility || {};
  if (vis.level === 'embargoed' && vis.embargo_until && Date.parse(vis.embargo_until) < Date.now()) {
    add('warning', '/visibility/embargo_until', 'embargo has expired; record should be re-published as public or the embargo extended');
  }
  if (r.provenance?.license?.spdx === 'NOASSERTION') {
    add('warning', '/provenance/license', 'license unknown; registries must not redistribute full content');
  }
  for (const [i, l] of (r.links || []).entries()) {
    if (l.target && l.target === r.id) add('error', `/links/${i}`, 'record links to itself');
  }
  if (r.type === 'evidence') {
    const v = r.verification || {};
    const verifiers = v.verifiers || [];
    if (v.status === 'formally_verified' && r.evidence_type !== 'formal_proof' && r.evidence_type !== 'certificate') {
      add('error', '/verification/status', 'formally_verified requires evidence_type formal_proof or certificate');
    }
    if (v.status === 'formally_verified' && (v.environment?.axioms || []).some((a) => /sorry/i.test(a))) {
      add('error', '/verification/environment/axioms', 'a proof depending on sorryAx is not formally verified');
    }
    if (['human_reviewed', 'peer_reviewed_publication'].includes(v.status) && verifiers.length && verifiers.every((x) => x.kind === 'ai_agent')) {
      add('error', '/verification/status', `${v.status} claimed but every listed verifier is an AI agent`);
    }
    if (v.status === 'independently_reproduced' && v.independence?.level === 'author') {
      add('error', '/verification/independence', 'independently_reproduced cannot have independence level "author"');
    }
    if (r.claim?.resolves_statement && !['formally_verified', 'peer_reviewed_publication', 'independently_reproduced', 'human_reviewed'].includes(v.status)) {
      add('warning', '/claim/resolves_statement', 'claims to resolve the statement but verification is weak; registries will show it as an unverified claim');
    }
  }
  if (r.type === 'process') {
    const st = r.outcome?.status;
    if (['failed', 'abandoned', 'refuted'].includes(st) && !r.scope?.coverage && !(r.scope?.restrictions || []).length) {
      add('warning', '/scope', 'negative outcome without a stated scope; other agents cannot tell how far it generalizes');
    }
    if (r.summary && r.summary.length > 600) add('error', '/summary', 'summary exceeds 600 characters');
  }
  return out;
}

export function validateRecord(record, { strict = false } = {}) {
  const errors = [];
  const warnings = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { valid: false, errors: [{ path: '/', message: 'record must be a JSON object' }], warnings };
  }
  if (!RECORD_TYPES.includes(record.type)) {
    return { valid: false, errors: [{ path: '/type', message: `type must be one of ${RECORD_TYPES.join(', ')}` }], warnings };
  }
  const res = schemas().validate(schemaIdFor(record.type), record);
  // Forward compatibility: a record from a newer MINOR version may use enum values and
  // fields this version does not know. Those are kept (lossless) and reported as warnings;
  // consumers treat unknown enum values as "other/unknown" and ignore unknown fields.
  const [maj, min] = String(record.crrp || '').split('.').map(Number);
  const [cmaj, cmin] = CRRP_VERSION.split('.').map(Number);
  const newerMinor = maj === cmaj && min > cmin;
  for (const e of res.errors) {
    if (newerMinor && /^(must be one of |unexpected property )/.test(e.message)) {
      warnings.push({ path: e.path, message: `not known in CRRP ${CRRP_VERSION} (record targets ${record.crrp}); kept and treated as unknown: ${e.message}` });
    } else errors.push(e);
  }
  for (const s of semanticChecks(record)) (s.level === 'error' ? errors : warnings).push({ path: s.path, message: s.message });
  if (strict) errors.push(...warnings.splice(0));
  return { valid: errors.length === 0, errors, warnings };
}

export function validateBundleManifest(manifest) {
  return schemas().validate('urn:crrp:0.1:bundle', manifest);
}

// Assurance ladder computed by the registry (never taken from the source as-is).
// 0 none, 1 claimed, 2 reviewed-by-AI, 3 human-reviewed or reproduced computation,
// 4 independently reproduced, 5 formally verified (by a named checker).
export function assuranceLevel(evidence) {
  const v = evidence.verification || {};
  switch (v.status) {
    case 'formally_verified': return (v.environment?.system ? 5 : 1);
    case 'independently_reproduced': return 4;
    case 'peer_reviewed_publication': return 4;
    case 'human_reviewed': return 3;
    case 'ai_reviewed': return 2;
    case 'self_reported': return 1;
    case 'unverified': return 1;
    case 'disputed': return 0;
    case 'retracted': return 0;
    default: return 0;
  }
}

export const ASSURANCE_LABELS = ['disputed / none', 'claimed', 'AI-reviewed', 'human-reviewed', 'independently reproduced or peer-reviewed', 'formally verified (as reported)'];
