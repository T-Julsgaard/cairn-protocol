// Canonical JSON serialization (RFC 8785 JSON Canonicalization Scheme subset)
// and content hashing for CRRP records.
//
// JCS rules implemented: object keys sorted by UTF-16 code units, no
// insignificant whitespace, numbers serialized with ECMAScript Number#toString
// (which is what RFC 8785 specifies), strings escaped per JSON.stringify.
import { createHash } from 'node:crypto';

export function canonicalize(value) {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite numbers are not allowed in canonical JSON');
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
  }
  throw new TypeError(`Unsupported value in canonical JSON: ${typeof value}`);
}

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// Fields excluded from the content hash: the hash itself and registry-local
// bookkeeping. Everything that carries research meaning is included.
const HASH_EXCLUDED_TOP = new Set(['content_hash', '_registry']);

export function contentBody(record) {
  const body = {};
  for (const [k, v] of Object.entries(record)) {
    if (!HASH_EXCLUDED_TOP.has(k)) body[k] = v;
  }
  if (body.provenance && typeof body.provenance === 'object') {
    // retrieval time changes on every sync but is not part of the content.
    const { retrieved_at, ...rest } = body.provenance;
    body.provenance = rest;
  }
  return body;
}

export function contentHash(record) {
  return 'sha256:' + sha256Hex(canonicalize(contentBody(record)));
}

export function withContentHash(record) {
  return { ...record, content_hash: contentHash(record) };
}

export function verifyContentHash(record) {
  return typeof record.content_hash === 'string' && record.content_hash === contentHash(record);
}
