import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Registry, ftsQuery } from '../src/registry/registry.js';
import { openDatabase, migrate, schemaVersion, MIGRATIONS } from '../src/registry/db.js';
import { compareStatements, numericSignature, tokens } from '../src/registry/matching.js';
import { syncSource } from '../src/adapters/index.js';
import { freshRegistry, statementRecord, SAMPLE_LOCAL, THEOREMDB } from './helpers.js';
import { validateBundleManifest } from '../src/core/protocol.js';
import { generateSigningKey, signBundle } from '../src/core/signing.js';

test('migrations apply once and are idempotent', () => {
  const db = openDatabase(':memory:');
  assert.equal(schemaVersion(db), MIGRATIONS.at(-1).version);
  assert.deepEqual(migrate(db), []);
  db.close();
});

test('migrations survive reopening an on-disk database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cairn-'));
  const p = join(dir, 'x.db');
  const r1 = new Registry({ path: p });
  r1.upsertSource({ id: 's', adapter: 'test', name: 'S' });
  r1.ingest('s', [statementRecord('crrp:test.org:1', 'Is every even number a sum of two primes?')]);
  r1.close();
  const r2 = new Registry({ path: p });
  assert.equal(r2.stats().records, 1);
  r2.close();
  rmSync(dir, { recursive: true, force: true });
});

test('ingest is idempotent and tracks versions by content hash', () => {
  const reg = new Registry();
  reg.upsertSource({ id: 's', adapter: 'test', name: 'S' });
  const rec = statementRecord('crrp:test.org:1', 'Does a perfect cuboid exist?');
  const a = reg.ingest('s', [rec]);
  assert.equal(a.added, 1);
  const b = reg.ingest('s', [{ ...rec, provenance: { ...rec.provenance, retrieved_at: new Date().toISOString() } }]);
  assert.equal(b.unchanged, 1, 'retrieval time alone is not a change');
  const c = reg.ingest('s', [{ ...rec, title: 'Perfect cuboid problem' }]);
  assert.equal(c.updated, 1);
  assert.equal(reg.history('crrp:test.org:1').length, 2);
});

test('complete snapshots mark missing records removed but keep them', () => {
  const reg = new Registry();
  reg.upsertSource({ id: 's', adapter: 'test', name: 'S' });
  reg.ingest('s', [statementRecord('crrp:test.org:1', 'Problem one text'), statementRecord('crrp:test.org:2', 'Problem two text')], { complete: true });
  const r = reg.ingest('s', [statementRecord('crrp:test.org:1', 'Problem one text')], { complete: true });
  assert.equal(r.removed, 1);
  const kept = reg.getRecord('crrp:test.org:2');
  assert.ok(kept && kept._registry.stale, 'removed records stay available, flagged stale');
});

test('one source cannot overwrite another source\'s record', () => {
  const reg = new Registry();
  reg.upsertSource({ id: 'a', adapter: 'test', name: 'A' });
  reg.upsertSource({ id: 'b', adapter: 'test', name: 'B' });
  reg.ingest('a', [statementRecord('crrp:a.org:1', 'Original text')]);
  const r = reg.ingest('b', [statementRecord('crrp:a.org:1', 'Hijacked text')]);
  assert.equal(r.rejected, 1);
  assert.equal(reg.getRecord('crrp:a.org:1').statement.text, 'Original text');
});

test('invalid records are rejected with messages, valid ones still ingest', () => {
  const reg = new Registry();
  reg.upsertSource({ id: 's', adapter: 'test', name: 'S' });
  const r = reg.ingest('s', [statementRecord('crrp:test.org:1', 'ok'), { type: 'statement', id: 'bad' }]);
  assert.equal(r.added, 1);
  assert.equal(r.rejected, 1);
  assert.equal(r.status, 'partial');
  assert.ok(r.messages[0].message.length > 0);
});

test('a failing adapter leaves previous records and records the failure', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const before = reg.stats().records;
  const res = await syncSource(reg, { ...THEOREMDB, config: { statements: ['does-not-exist'], searchQueries: {} } }, { mode: 'fixture' });
  assert.equal(res.status, 'failed');
  assert.equal(reg.stats().records, before);
  const src = reg.sources().find((s) => s.id === 'theoremdb');
  assert.equal(src.last_status, 'failed');
  assert.ok(src.last_success_at, 'last success time is preserved');
});

test('FTS queries are sanitized (no operator injection)', () => {
  assert.equal(ftsQuery('APN" OR title:*'), '"APN"* "OR"* "title"*');
  assert.equal(ftsQuery(')))'), '');
  const reg = new Registry();
  reg.upsertSource({ id: 's', adapter: 'test', name: 'S' });
  reg.ingest('s', [statementRecord('crrp:test.org:1', 'Sidon sets in groups')]);
  assert.equal(reg.search('sidon) "').total, 1);
  assert.equal(reg.search('sid*').total, 1, 'prefix search still works');
  assert.equal(reg.search('"; DROP TABLE records; --').total, 0);
});

test('numeric parameters block text matches between different problems', () => {
  const a = statementRecord('crrp:a.org:1', 'Does there exist an APN permutation in dimension 8?');
  const b = statementRecord('crrp:b.org:1', 'Does there exist an APN permutation in dimension 6?');
  const c = statementRecord('crrp:c.org:1', 'Is there an APN permutation of dimension 8 over F_2?');
  const ab = compareStatements(a, b), ac = compareStatements(a, c);
  assert.ok(ab.numericConflict);
  assert.ok(ac.score > ab.score);
  assert.ok(ac.score <= 0.7, 'text-only matches are capped below identity');
  assert.deepEqual([...numericSignature('an 8-bit S-box with eight outputs')].sort(), ['8']);
  assert.ok(tokens('\\mathbb{F}_2^8').includes('f'));
});

test('shared problem identifiers produce strong matches; shared citations only weak ones', () => {
  const a = statementRecord('crrp:a.org:1', 'Erdős problem forty-five', { identifiers: [{ scheme: 'erdosproblems', value: '45' }] });
  const b = statementRecord('crrp:b.org:1', 'Some Lean statement', { identifiers: [{ scheme: 'erdosproblems', value: '#045' }] });
  const c = statementRecord('crrp:c.org:1', 'Some other problem', { identifiers: [{ scheme: 'doi', value: '10.1/x' }] });
  const d = statementRecord('crrp:d.org:1', 'Unrelated question', { identifiers: [{ scheme: 'doi', value: 'https://doi.org/10.1/X' }] });
  assert.equal(compareStatements(a, b).method, 'identifier');
  assert.ok(compareStatements(a, b).score >= 0.9);
  assert.ok(compareStatements(c, d).score < 0.5);
});

test('clusters only merge on identifiers or curator decisions, never on text alone', () => {
  const reg = new Registry();
  for (const s of ['a', 'b', 'c']) reg.upsertSource({ id: s, adapter: 'test', name: s });
  reg.ingest('a', [statementRecord('crrp:a.org:1', 'Does there exist an APN permutation of the binary vector space of dimension 8?', { title: 'APN permutation dimension 8' })]);
  reg.ingest('b', [statementRecord('crrp:b.org:1', 'Is there an APN permutation of dimension 8 over the binary field?', { title: 'APN permutation in dimension 8' })]);
  const m = reg.matchesFor('crrp:a.org:1');
  assert.equal(m.length, 1);
  assert.equal(m[0].method, 'text');
  assert.equal(reg.clusterOf('crrp:a.org:1').members.length, 1);
  reg.decideMatch('crrp:a.org:1', 'crrp:b.org:1', 'confirmed', 'tester');
  assert.equal(reg.clusterOf('crrp:a.org:1').members.length, 2);
  reg.decideMatch('crrp:a.org:1', 'crrp:b.org:1', 'rejected', 'tester');
  assert.equal(reg.clusterOf('crrp:a.org:1').members.length, 1);
  reg.recomputeMatches();
  assert.equal(reg.matchesFor('crrp:a.org:1')[0].decision, 'rejected', 'human decisions survive recomputation');
});

test('private records are hidden by default and never exported publicly', async () => {
  const reg = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  assert.equal(reg.getRecord('crrp:local.sample:statement'), null);
  assert.ok(reg.getRecord('crrp:local.sample:statement', { includePrivate: true }));
  assert.equal(reg.search('synthetic').total, 0);
  assert.ok(reg.search('synthetic', { viewer: { includePrivate: true } }).total > 0);
  const dir = mkdtempSync(join(tmpdir(), 'cairn-export-'));
  const man = reg.exportBundle(dir);
  const body = readFileSync(join(dir, 'records.jsonl'), 'utf8');
  assert.ok(!body.includes('local.sample'));
  assert.ok(!/synthetic/i.test(body));
  assert.equal(man.visibility_ceiling, 'public');
  rmSync(dir, { recursive: true, force: true });
});

test('a private source is not disclosed to public viewers (sources list, counts, stats)', async () => {
  const reg = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  const pub = reg.sources({});
  assert.ok(!pub.some((s) => s.id === 'local-sample'), 'private source hidden');
  assert.ok(pub.some((s) => s.id === 'theoremdb'));
  assert.ok(reg.sources({ includePrivate: true }).some((s) => s.id === 'local-sample' && s.record_count > 0));
  assert.equal(reg.stats({}).hidden_non_public, undefined, 'public stats do not reveal how much is hidden');
  assert.equal(reg.sourceVisible('local-sample', {}), false);
});

test('public stubs reveal existence but not content', () => {
  const reg = new Registry();
  reg.upsertSource({ id: 's', adapter: 'test', name: 'S' });
  const st = statementRecord('crrp:pub.org:1', 'Public problem');
  const p = {
    crrp: '0.1', type: 'process', id: 'crrp:local.x:p1', title: 'Secret idea', process_kind: 'attempt', about: ['crrp:pub.org:1'],
    summary: 'Secret approach details', outcome: { status: 'active' },
    provenance: { origin: { platform: 'me' }, license: { spdx: 'NOASSERTION' } }, visibility: { level: 'private', public_stub: true },
  };
  reg.ingest('s', [st, p]);
  const stub = reg.getRecord('crrp:local.x:p1');
  assert.ok(stub.stub);
  assert.ok(!JSON.stringify(stub).includes('Secret'));
  assert.equal(reg.problemView('crrp:pub.org:1').stubs.length, 1);
});

test('expired embargo makes a record visible; active embargo hides it', () => {
  const reg = new Registry();
  reg.upsertSource({ id: 's', adapter: 'test', name: 'S' });
  reg.ingest('s', [
    statementRecord('crrp:e.org:old', 'Old embargo', { visibility: { level: 'embargoed', embargo_until: '2020-01-01' } }),
    statementRecord('crrp:e.org:new', 'Future embargo', { visibility: { level: 'embargoed', embargo_until: '2099-01-01' } }),
  ]);
  assert.ok(reg.getRecord('crrp:e.org:old'));
  assert.equal(reg.getRecord('crrp:e.org:new'), null);
});

test('bundle export/import round-trips and detects tampering', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const dir = mkdtempSync(join(tmpdir(), 'cairn-bundle-'));
  const man = reg.exportBundle(dir);
  assert.ok(man.record_count > 3);
  const other = new Registry();
  const r = other.importBundle(dir, { sourceId: 'mirror' });
  assert.equal(r.added, man.record_count);
  const orig = reg.getRecord('crrp:theoremdb.org:apn-permutation-f256');
  const copy = other.getRecord('crrp:theoremdb.org:apn-permutation-f256');
  assert.equal(copy.content_hash, orig.content_hash, 'content hash survives the round trip');
  writeFileSync(join(dir, 'records.jsonl'), readFileSync(join(dir, 'records.jsonl'), 'utf8').replace('APN', 'XYZ'));
  assert.throws(() => new Registry().importBundle(dir), /does not match/);
  rmSync(dir, { recursive: true, force: true });
});

test('curator decisions travel in bundles and do not override local decisions', () => {
  const reg = new Registry();
  reg.upsertSource({ id: 'src', adapter: 'test', name: 'test' });
  reg.ingest('src', [
    statementRecord('crrp:a.org:p1', 'Does every widget admit a sprocket of order seven'),
    statementRecord('crrp:b.org:q1', 'Sprocket existence for widgets, order seven case'),
    statementRecord('crrp:c.org:r1', 'An unrelated question about gadgets'),
  ]);
  reg.decideMatch('crrp:a.org:p1', 'crrp:b.org:q1', 'confirmed', 'curator-alice');
  reg.decideMatch('crrp:a.org:p1', 'crrp:c.org:r1', 'rejected', 'curator-alice');
  const dir = mkdtempSync(join(tmpdir(), 'cairn-bundle-'));
  const man = reg.exportBundle(dir);
  assert.equal(man.decision_count, 2);
  assert.ok(validateBundleManifest(man).valid, 'manifest with decisions validates');
  const mirror = new Registry();
  const r = mirror.importBundle(dir, { sourceId: 'mirror' });
  assert.equal(r.decisions_applied, 2);
  const m = mirror.db.prepare("SELECT decision, decided_by FROM matches WHERE a='crrp:a.org:p1' AND b='crrp:b.org:q1'").get();
  assert.ok(m, 'confirmed pair present after import');
  assert.equal(m.decision, 'confirmed');
  assert.match(m.decided_by, /curator-alice \(via bundle /);
  // a local decision wins over an imported one
  const local = new Registry();
  local.upsertSource({ id: 'src', adapter: 'test', name: 'test' });
  local.ingest('src', [statementRecord('crrp:a.org:p1', 'x widget sprocket'), statementRecord('crrp:b.org:q1', 'y widget sprocket')]);
  local.decideMatch('crrp:a.org:p1', 'crrp:b.org:q1', 'rejected', 'local-bob');
  const r2 = local.importBundle(dir, { sourceId: 'mirror2' });
  assert.equal(local.db.prepare("SELECT decision FROM matches WHERE a='crrp:a.org:p1' AND b='crrp:b.org:q1'").get().decision, 'rejected');
  assert.ok(r2.decisions_applied <= 1);
  writeFileSync(join(dir, 'decisions.jsonl'), readFileSync(join(dir, 'decisions.jsonl'), 'utf8').replace('rejected', 'confirmed'));
  assert.throws(() => new Registry().importBundle(dir), /decisions_sha256/);
  rmSync(dir, { recursive: true, force: true });
});

test('change feed lets a second registry mirror the first by polling, including removals; private records never appear', async () => {
  const a = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  const b = new Registry();
  const pull = () => {
    let cursor = b.db.prepare("SELECT last_cursor FROM sources WHERE id='mirror'").get()?.last_cursor || '';
    for (let i = 0; i < 100; i++) {
      const page = a.changes({ cursor, limit: 7 });
      assert.ok(!JSON.stringify(page.changes).includes('local.sample'), 'feed never carries private records');
      b.applyChanges('mirror', page);
      cursor = page.next_cursor;
      if (page.complete) return;
    }
    throw new Error('feed did not complete');
  };
  pull();
  const publicIds = a.db.prepare("SELECT id FROM records WHERE visibility='public' AND removed_at IS NULL ORDER BY id").all().map((r) => r.id);
  const mirrored = b.db.prepare('SELECT id FROM records WHERE removed_at IS NULL ORDER BY id').all().map((r) => r.id);
  assert.deepEqual(mirrored, publicIds);
  assert.equal(a.changes({ cursor: b.db.prepare("SELECT last_cursor FROM sources WHERE id='mirror'").get().last_cursor }).changes.length, 0, 'nothing new after a full pull');
  // the source drops one record and changes another
  const all = a.db.prepare("SELECT record_json FROM records WHERE source_id='theoremdb' AND removed_at IS NULL ORDER BY id").all().map((r) => JSON.parse(r.record_json));
  const [gone, changed, ...rest] = all;
  const { content_hash: _h, ...base } = changed;
  const r = a.ingest('theoremdb', [{ ...base, title: changed.title + ' (revised)' }, ...rest], { complete: true });
  assert.equal(r.updated, 1);
  pull();
  assert.ok(b.db.prepare('SELECT removed_at FROM records WHERE id=?').get(gone.id).removed_at, 'removal mirrored');
  const hist = a.history(changed.id, {}, { full: true });
  assert.equal(hist.length, 2, 'both versions kept');
  assert.notEqual(hist[0].record.title, hist[1].record.title);
  assert.match(b.getRecord(changed.id).title, /\(revised\)$/, 'update mirrored');
});

test('incremental bundles carry only records changed since the previous bundle', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const d1 = mkdtempSync(join(tmpdir(), 'cairn-b1-'));
  const d2 = mkdtempSync(join(tmpdir(), 'cairn-b2-'));
  const full = reg.exportBundle(d1);
  const recs = reg.db.prepare("SELECT record_json FROM records WHERE source_id='theoremdb' ORDER BY id").all().map((r) => JSON.parse(r.record_json));
  const { content_hash: _h, ...first } = recs[0];
  reg.ingest('theoremdb', [{ ...first, title: first.title + ' (v2)' }]);
  const inc = reg.exportBundle(d2, { since: full['x-cairn-cursor'], previous: full });
  assert.equal(inc.record_count, 1);
  assert.equal(inc.since, full['x-cairn-cursor']);
  assert.equal(inc.previous_bundle.bundle_id, full.bundle_id);
  assert.ok(validateBundleManifest(inc).valid);
  const mirror = new Registry();
  mirror.importBundle(d1, { sourceId: 'mirror' });
  const r = mirror.importBundle(d2, { sourceId: 'mirror' });
  assert.equal(r.updated, 1);
  assert.match(mirror.getRecord(first.id).title, /\(v2\)$/);
  assert.equal(mirror.db.prepare("SELECT COUNT(*) n FROM records WHERE removed_at IS NULL").get().n, full.record_count, 'an incremental import does not remove records on its own');
  // a later increment carries a removal as a tombstone
  const d3 = mkdtempSync(join(tmpdir(), 'cairn-b3-'));
  const live = reg.db.prepare("SELECT record_json FROM records WHERE source_id='theoremdb' AND removed_at IS NULL ORDER BY id").all().map((r) => { const { content_hash: _c, ...x } = JSON.parse(r.record_json); return x; });
  const dropped = live.pop();
  reg.ingest('theoremdb', live, { complete: true });
  const inc2 = reg.exportBundle(d3, { since: inc['x-cairn-cursor'], previous: inc });
  assert.equal(inc2.removed_count, 1);
  assert.ok(validateBundleManifest(inc2).valid);
  const r3 = mirror.importBundle(d3, { sourceId: 'mirror' });
  assert.equal(r3.removed, 1);
  assert.ok(mirror.db.prepare('SELECT removed_at FROM records WHERE id=?').get(dropped.id).removed_at, 'tombstone applied, record kept');
  writeFileSync(join(d3, 'removed.jsonl'), '{"id":"crrp:x.org:y","removed_at":"2026-01-01T00:00:00Z"}\n');
  assert.throws(() => new Registry().importBundle(d3), /removed_sha256/);
  rmSync(d3, { recursive: true, force: true });
  rmSync(d1, { recursive: true, force: true }); rmSync(d2, { recursive: true, force: true });
});

test('signed bundles: valid signature by a trusted key is required when asked; tampering and untrusted keys fail', async () => {
  const reg = await freshRegistry([THEOREMDB]);
  const dir = mkdtempSync(join(tmpdir(), 'cairn-sig-'));
  reg.exportBundle(dir);
  const k = generateSigningKey(), other = generateSigningKey();
  signBundle(dir, k.privateKeyPem, { signer: 'test publisher' });
  const ok = new Registry().importBundle(dir, { trustedKeys: [k.publicKeyPem], requireSignature: true });
  assert.equal(ok.signature.trusted, true);
  assert.throws(() => new Registry().importBundle(dir, { trustedKeys: [other.publicKeyPem], requireSignature: true }), /untrusted key/);
  assert.equal(new Registry().importBundle(dir, { trustedKeys: [other.publicKeyPem, k.publicKeyPem], requireSignature: true }).signature.trusted, true, 'key rotation: any key in the trusted set verifies');
  assert.throws(() => new Registry().importBundle(dir, { trustedKeys: [k.publicKeyPem], revokedKeyIds: [k.keyId] }), /revoked key/, 'revocation beats trust');
  assert.equal(new Registry().importBundle(dir).signature.valid, true, 'signature reported even when not required');
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...m, publisher: { name: 'someone else' } }, null, 2) + '\n');
  assert.throws(() => new Registry().importBundle(dir), /signature does not verify/);
  const unsigned = mkdtempSync(join(tmpdir(), 'cairn-unsig-'));
  reg.exportBundle(unsigned);
  assert.throws(() => new Registry().importBundle(unsigned, { trustedKeys: [k.publicKeyPem], requireSignature: true }), /not signed/);
  rmSync(dir, { recursive: true, force: true }); rmSync(unsigned, { recursive: true, force: true });
});

test('crrp-feed adapter mirrors another registry over its change feed, including removals', async () => {
  const a = await freshRegistry([THEOREMDB, SAMPLE_LOCAL]);
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url); seen.push(u.hostname);
    const page = a.changes({ cursor: u.searchParams.get('cursor') || '', limit: Number(u.searchParams.get('limit')), viewer: {} });
    return new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const b = new Registry();
    const src = { id: 'mirror', adapter: 'crrp-feed', name: 'Mirror', available: true, config: { url: 'https://registry.example.test', pageSize: 40, minIntervalMs: 0 } };
    const r1 = await syncSource(b, src, { mode: 'live' });
    const pub = a.db.prepare("SELECT COUNT(*) n FROM records WHERE visibility='public' AND removed_at IS NULL").get().n;
    assert.equal(r1.added, pub);
    assert.equal(b.db.prepare("SELECT COUNT(*) n FROM records WHERE id LIKE 'crrp:local.%'").get().n, 0, 'nothing private crosses');
    const live = a.db.prepare("SELECT record_json FROM records WHERE source_id='theoremdb' AND removed_at IS NULL ORDER BY id").all().map((r) => { const { content_hash: _c, ...x } = JSON.parse(r.record_json); return x; });
    const dropped = live.pop();
    a.ingest('theoremdb', live, { complete: true });
    const r2 = await syncSource(b, src, { mode: 'live' });
    assert.equal(r2.removed, 1);
    assert.ok(b.db.prepare('SELECT removed_at FROM records WHERE id=?').get(dropped.id).removed_at);
    assert.ok(seen.every((h) => h === 'registry.example.test'));
  } finally { globalThis.fetch = realFetch; }
});

test('crrp-feed adapter refuses plain HTTP and a cursor that does not advance', async () => {
  const { default: feed } = await import('../src/adapters/crrp-feed.js');
  await assert.rejects(feed.fetch({ url: 'http://registry.example.test' }, { mode: 'live' }), /must be https/);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ changes: [], next_cursor: '7', complete: false }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    await assert.rejects(feed.fetch({ url: 'https://registry.example.test', minIntervalMs: 0 }, { mode: 'live' }), /cursor did not advance/);
  } finally { globalThis.fetch = realFetch; }
});

test('local contributions require the local namespace and valid records', () => {
  const reg = new Registry();
  const bad = reg.contribute(statementRecord('crrp:theoremdb.org:x', 'spoofing a platform'));
  assert.equal(bad.ok, false);
  const ok = reg.contribute(statementRecord('crrp:local.me:1', 'My own question'));
  assert.equal(ok.ok, true);
  assert.equal(reg.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='contribute'").get().n, 1);
});
