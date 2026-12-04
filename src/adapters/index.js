// Adapter registry and sync runner. To add a platform, write a module that
// exports { name, description, fetch(config, { mode }) } returning
// { records: CRRP[], complete: boolean, sourceVersion, messages } and register it here.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import crrpFolder from './crrp-folder.js';
import erdosproblems from './erdosproblems.js';
import formalConjectures from './formal-conjectures.js';
import theoremdb from './theoremdb.js';
import researchRecords from './research-records.js';
import markdownNotes from './markdown-notes.js';
import conjectureSearchTemplate from './conjecture-search-template.js';
import formalizationYaml from './formalization-yaml.js';
import crrpFeed from './crrp-feed.js';
import leftToSolve from './left-to-solve.js';

export const ADAPTERS = Object.fromEntries([crrpFolder, erdosproblems, formalConjectures, theoremdb, researchRecords, markdownNotes, conjectureSearchTemplate, formalizationYaml, crrpFeed, leftToSolve].map((a) => [a.name, a]));

const here = dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = resolve(here, '..', '..');

/** A hand-edited JSON config file: a byte-order mark is accepted and a syntax error names the file. */
function readConfigJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    throw new Error(`${path}: ${e.code === 'ENOENT' ? 'file not found' : e.message}`);
  }
}

export const DEFAULT_SOURCES = join(PROJECT_ROOT, 'config', 'sources.json');
export const LOCAL_SOURCES = join(PROJECT_ROOT, 'config', 'sources.local.json');

/**
 * Sources to sync. The default config is extended by config/sources.local.json when it exists:
 * a git-ignored file for this machine's private research folders. A local entry replaces a
 * shared entry with the same id.
 */
export function loadSourceConfig(path = DEFAULT_SOURCES, localPath = path === DEFAULT_SOURCES ? LOCAL_SOURCES : null) {
  const cfg = readConfigJson(path);
  if (!Array.isArray(cfg.sources)) throw new Error(`${path}: expected {"sources": [...]}`);
  let sources = cfg.sources;
  if (localPath && existsSync(localPath)) {
    const local = readConfigJson(localPath);
    if (!Array.isArray(local.sources)) throw new Error(`${localPath}: expected {"sources": [...]}`);
    const localIds = new Set(local.sources.map((s) => s.id));
    sources = [...sources.filter((s) => !localIds.has(s.id)), ...local.sources];
  }
  return sources.map((s) => {
    const config = { ...s.config };
    if (config.path) config.path = resolve(PROJECT_ROOT, config.path);
    return { ...s, config, available: !config.path || existsSync(config.path) };
  });
}

export async function syncSource(registry, source, { mode = 'fixture', log = () => {}, deferMatches = false } = {}) {
  const adapter = ADAPTERS[source.adapter];
  if (!adapter) throw new Error(`unknown adapter ${source.adapter}`);
  // A local folder that is absent and was never synced is optional (someone else's machine,
  // a fresh clone): skip it quietly. If it was synced before, its disappearance is a failure.
  if (!source.available && !registry.sources().some((s) => s.id === source.id)) {
    log(`${source.id}: skipped (local folder not present on this machine)`);
    return { status: 'skipped' };
  }
  registry.upsertSource({ id: source.id, adapter: source.adapter, name: source.name, homepage: source.homepage || null,
    config: { ...source.config, path: source.config.path ? '[local path]' : undefined }, default_visibility: source.default_visibility || 'public' });
  if (!source.available) {
    const msg = `source path not available: ${source.id}`;
    registry.recordSyncFailure(source.id, msg);
    log(msg);
    return { status: 'failed', error: msg };
  }
  try {
    const res = await adapter.fetch(source.config, { mode });
    if (!res || !Array.isArray(res.records)) throw new Error(`adapter ${source.adapter} returned no records array`);
    // An empty "complete" snapshot from a remote source is far more likely an upstream glitch than
    // the platform removing everything, so it fails the sync instead of marking every record removed.
    // A local folder is the operator's own; emptying it is deliberate.
    if (res.complete && res.records.length === 0 && !source.config.path && registry.sourceRecordCount(source.id) > 0) {
      throw new Error('empty snapshot from a source that had records; kept the previous records (sync again later)');
    }
    const out = registry.ingest(source.id, res.records, { complete: res.complete, sourceVersion: res.sourceVersion || source.config.sourceVersion || null, messages: res.messages || [], deferMatches });
    log(`${source.id}: ${out.status} +${out.added} ~${out.updated} =${out.unchanged} -${out.removed} rejected ${out.rejected}`);
    return out;
  } catch (e) {
    // A failing source never breaks the registry: previous records stay, marked by last sync status.
    const msg = e instanceof Error ? e.message : String(e);
    registry.recordSyncFailure(source.id, msg);
    log(`${source.id}: FAILED ${msg}`);
    return { status: 'failed', error: msg };
  }
}

export function applyCurations(registry, path = join(PROJECT_ROOT, 'config', 'curations.json')) {
  if (!existsSync(path)) return 0;
  const cur = readConfigJson(path);
  let n = 0;
  for (const m of cur.matches || []) {
    const [a, b] = m.a < m.b ? [m.a, m.b] : [m.b, m.a];
    const exists = registry.db.prepare('SELECT 1 FROM matches WHERE a=? AND b=?').get(a, b);
    if (!exists) {
      // curated pair that the matcher did not propose: add it with the curator's reasons
      registry.db.prepare(`INSERT INTO matches (a, b, score, method, reasons_json, decision, decided_by, updated_at) VALUES (?, ?, ?, 'curated', ?, ?, ?, ?)`)
        .run(a, b, 1, JSON.stringify([m.rationale]), m.decision, m.decided_by, new Date().toISOString());
    } else {
      registry.db.prepare('UPDATE matches SET decision=?, decided_by=? WHERE a=? AND b=?').run(m.decision, m.decided_by, a, b);
      const r = registry.db.prepare('SELECT reasons_json FROM matches WHERE a=? AND b=?').get(a, b);
      const reasons = JSON.parse(r.reasons_json);
      if (m.rationale && !reasons.includes(m.rationale)) { reasons.push(`curator: ${m.rationale}`); registry.db.prepare('UPDATE matches SET reasons_json=? WHERE a=? AND b=?').run(JSON.stringify(reasons), a, b); }
    }
    n++;
  }
  return n;
}

/**
 * Fill an EMPTY registry from the recorded fixtures (offline, no network), so a fresh clone
 * works without a manual `sync`: the database is a git-ignored cache. Returns true if it ran.
 * In-memory databases are left alone (tests build their own).
 */
export async function bootstrapIfEmpty(registry, { log = () => {}, dbPath, configPath } = {}) {
  if (dbPath === ':memory:') return false;
  if (registry.db.prepare('SELECT 1 FROM records LIMIT 1').get()) return false;
  log('Cairn: the registry is empty; importing the recorded fixtures (offline, one time, a few seconds).');
  await syncAll(registry, { mode: 'fixture', log, configPath });
  return true;
}

export async function syncAll(registry, { mode = 'fixture', only, log = () => {}, configPath } = {}) {
  const sources = loadSourceConfig(configPath).filter((s) => s.enabled !== false && (!only || only.includes(s.id)));
  // Locally contributed records (agents' record_attempt, POST /contributions) are journaled as files;
  // re-reading them here means a rebuilt database gets them back.
  const journal = registry.contributionsDir;
  if (journal && existsSync(journal) && (!only || only.includes('local-contributions'))) {
    sources.push({ id: 'local-contributions', adapter: 'crrp-folder', name: 'Local contributions', default_visibility: 'private', available: true, config: { path: journal } });
  }
  const results = {};
  for (const s of sources) results[s.id] = await syncSource(registry, s, { mode, log, deferMatches: true });
  registry.recomputeMatches();
  const curated = applyCurations(registry);
  log(`applied ${curated} curated match decisions`);
  return results;
}
