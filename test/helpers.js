import { join } from 'node:path';
import { Registry } from '../src/registry/registry.js';
import { syncSource, PROJECT_ROOT } from '../src/adapters/index.js';

export const FIX = join(PROJECT_ROOT, 'fixtures');

export const SAMPLE_LOCAL = {
  id: 'local-sample', adapter: 'research-records', name: 'Synthetic local research', default_visibility: 'private', available: true,
  config: {
    path: join(FIX, 'local-research-sample'), namespace: 'local.sample', platformName: 'Synthetic local research', visibility: 'private',
    statement: { title: 'APN permutation on 256 elements (synthetic local)', text: 'Is there a bijection on $\\mathbb{F}_2^8$ with differential uniformity two?', keywords: ['APN permutation', 'dimension 8'], status: 'open' },
  },
};

export const THEOREMDB = { id: 'theoremdb', adapter: 'theoremdb', name: 'TheoremDB', available: true,
  config: { statements: ['apn-permutation-f256'], searchQueries: { 'apn-permutation-f256': 'apn' } } };
export const ERDOS = { id: 'erdosproblems', adapter: 'erdosproblems', name: 'Erdős Problems', available: true, config: { numbers: ['1', '2', '3', '45', '677', '699'] } };
export const FC = { id: 'formal-conjectures', adapter: 'formal-conjectures', name: 'Formal Conjectures', available: true, config: { collections: ['Erdős Problems'] } };

export async function freshRegistry(sources = [THEOREMDB, SAMPLE_LOCAL]) {
  const reg = new Registry();
  for (const s of sources) {
    const r = await syncSource(reg, s, { mode: 'fixture' });
    if (r.status === 'failed') throw new Error(`fixture sync failed for ${s.id}: ${r.error}`);
  }
  reg.recomputeMatches();
  return reg;
}

export function statementRecord(id, text, extra = {}) {
  return {
    crrp: '0.1', type: 'statement', id, title: extra.title || text.slice(0, 60), statement_kind: 'open_problem',
    statement: { text, format: 'text' },
    provenance: { origin: { platform: 'test' }, license: { spdx: 'CC0-1.0', redistribution: 'full' } },
    visibility: { level: 'public' }, ...extra,
  };
}
