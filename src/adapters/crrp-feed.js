// Mirror another CRRP registry through its change feed (GET /api/v1/changes) over HTTPS.
// Each sync pages from the start and returns the full current snapshot (complete: true),
// so records the other registry removed are marked removed here too. Read-only; the host
// must be listed in config.allowHosts. Records keep their original provenance.
import { HttpClient } from './http.js';

export default {
  name: 'crrp-feed',
  description: 'Mirror of another CRRP registry via its change feed (read-only, HTTPS).',
  async fetch(config, { mode = 'fixture' } = {}) {
    const base = new URL(config.url);
    if (base.protocol !== 'https:') throw new Error('crrp-feed: url must be https');
    const http = new HttpClient({ adapter: 'crrp-feed', mode, allowHosts: config.allowHosts || [base.hostname], minIntervalMs: config.minIntervalMs ?? 1000 });
    const records = new Map();
    let cursor = '';
    const maxPages = config.maxPages || 1000;
    for (let i = 0; i < maxPages; i++) {
      const u = new URL('/api/v1/changes', base);
      u.searchParams.set('limit', String(config.pageSize || 500));
      if (cursor) u.searchParams.set('cursor', cursor);
      const page = await http.getJson(u.toString(), `changes-${cursor || '0'}.json`);
      for (const c of page.changes || []) {
        if (c.op === 'upsert' && c.record && typeof c.record === 'object') {
          const { content_hash, ...rec } = c.record;   // recomputed locally
          records.set(c.id, rec);
        } else if (c.op === 'remove') records.delete(c.id);
      }
      if (page.complete) return { records: [...records.values()], complete: true, sourceVersion: page.next_cursor || null, messages: [] };
      if (!page.next_cursor || page.next_cursor === cursor) throw new Error('crrp-feed: cursor did not advance');
      cursor = page.next_cursor;
    }
    throw new Error(`crrp-feed: more than ${maxPages} pages`);
  },
};
