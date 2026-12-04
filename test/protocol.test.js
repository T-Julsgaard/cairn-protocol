import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalize, contentHash, withContentHash, verifyContentHash } from '../src/core/canonical.js';
import { validateRecord, assuranceLevel, SCHEMA_DIR } from '../src/core/protocol.js';
import { SchemaRegistry } from '../src/core/jsonschema.js';
import { PROJECT_ROOT } from '../src/adapters/index.js';

const examples = readdirSync(join(PROJECT_ROOT, 'protocol', 'examples')).map((f) => JSON.parse(readFileSync(join(PROJECT_ROOT, 'protocol', 'examples', f), 'utf8')));
const clone = (x) => JSON.parse(JSON.stringify(x));
const byType = (t) => clone(examples.find((e) => e.type === t));

test('canonical JSON sorts keys, drops undefined and is stable', () => {
  assert.equal(canonicalize({ b: 1, a: [2, { d: null, c: 'x' }], u: undefined }), '{"a":[2,{"c":"x","d":null}],"b":1}');
  assert.equal(canonicalize(-0), '0');
  assert.throws(() => canonicalize(NaN));
});

test('content hash ignores key order and retrieval time but not content', () => {
  const a = byType('statement');
  const b = Object.fromEntries(Object.entries(clone(a)).reverse());
  b.provenance = { ...a.provenance, retrieved_at: '2030-01-01T00:00:00Z' };
  assert.equal(contentHash(a), contentHash(b));
  const c = clone(a); c.statement.text += ' (changed)';
  assert.notEqual(contentHash(a), contentHash(c));
  assert.ok(verifyContentHash(withContentHash(a)));
});

test('all protocol examples validate', () => {
  for (const e of examples) {
    const v = validateRecord(e);
    assert.ok(v.valid, `${e.id}: ${JSON.stringify(v.errors)}`);
  }
});

test('all schemas are well-formed JSON with $id and resolvable refs', () => {
  const reg = new SchemaRegistry();
  for (const f of readdirSync(SCHEMA_DIR)) reg.add(JSON.parse(readFileSync(join(SCHEMA_DIR, f), 'utf8')));
  for (const e of examples) assert.ok(reg.validate(`urn:crrp:0.1:${e.type}`, e).valid);
});

test('schema rejects unknown top-level fields but accepts x- and ext extensions', () => {
  const s = byType('statement');
  assert.equal(validateRecord({ ...s, colour: 'red' }).valid, false);
  assert.equal(validateRecord({ ...s, 'x-colour': 'red', ext: { 'acme:score': 3 } }).valid, true);
  assert.equal(validateRecord({ ...s, ext: { score: 3 } }).valid, false, 'ext keys must be namespaced');
});

test('id pattern, required provenance and visibility are enforced', () => {
  const s = byType('statement');
  assert.equal(validateRecord({ ...s, id: 'not-an-id' }).valid, false);
  const { provenance, ...noProv } = s;
  assert.equal(validateRecord(noProv).valid, false);
  assert.equal(validateRecord({ ...s, visibility: { level: 'embargoed' } }).valid, false, 'embargo needs a date');
});

test('negative process outcomes require a reason', () => {
  const p = byType('process');
  delete p.outcome.reason;
  const v = validateRecord(p);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.message.includes('reason')));
});

test('AI review can never be recorded as formal verification or human review', () => {
  const e = byType('evidence');
  e.evidence_type = 'ai_review';
  e.verification = { status: 'formally_verified', environment: { system: 'lean4' } };
  assert.equal(validateRecord(e).valid, false);
  e.evidence_type = 'written_proof';
  e.verification = { status: 'human_reviewed', verifiers: [{ kind: 'ai_agent', name: 'some model' }] };
  assert.equal(validateRecord(e).valid, false);
});

test('formal verification needs a named checker and no sorry axiom', () => {
  const e = byType('evidence');
  e.evidence_type = 'formal_proof';
  e.verification = { status: 'formally_verified' };
  assert.equal(validateRecord(e).valid, false);
  e.verification = { status: 'formally_verified', environment: { system: 'lean4', axioms: ['propext', 'sorryAx'] } };
  assert.equal(validateRecord(e).valid, false);
  e.verification = { status: 'formally_verified', environment: { system: 'lean4', version: '4.24.0', axioms: ['propext'] } };
  assert.equal(validateRecord(e).valid, true);
  assert.equal(assuranceLevel(e), 5);
});

test('content_hash mismatch is an error', () => {
  const s = withContentHash(byType('statement'));
  s.title = 'tampered';
  assert.equal(validateRecord(s).valid, false);
});

test('newer minor versions warn, other major versions fail', () => {
  const s = byType('statement');
  assert.equal(validateRecord({ ...s, crrp: '0.9' }).valid, true);
  assert.ok(validateRecord({ ...s, crrp: '0.9' }).warnings.length > 0);
});

test('newer minor versions: unknown enum values and fields are kept as warnings, same version stays strict', () => {
  const p = byType('process');
  const future = { ...p, crrp: '0.2', process_kind: 'simulation', new_field: { x: 1 } };
  const v = validateRecord(future);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  assert.ok(v.warnings.some((w) => /process_kind/.test(w.path) && /treated as unknown/.test(w.message)));
  assert.ok(v.warnings.some((w) => /new_field/.test(w.message)));
  const current = validateRecord({ ...p, process_kind: 'simulation' });
  assert.equal(current.valid, false, 'same-version records stay strict');
  assert.equal(validateRecord({ ...future, about: [] }).valid, false, 'structural errors still fail for newer minors');
  assert.equal(validateRecord({ ...p, crrp: '1.0' }).valid, false);
});
