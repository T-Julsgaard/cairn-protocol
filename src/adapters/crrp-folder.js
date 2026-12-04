// Native adapter: a folder (or git checkout) of CRRP records, as *.json files
// or *.jsonl lines. This is what a platform that adopts the protocol publishes.
import { resolve } from 'node:path';
import { listRecordFiles, readRecordFile } from '../core/record-files.js';

export default {
  name: 'crrp-folder',
  description: 'Reads native CRRP records (*.json / *.jsonl) from a local folder.',
  async fetch(config) {
    const root = resolve(config.path);
    const records = [];
    const messages = [];
    for (const f of listRecordFiles(root)) {
      const r = readRecordFile(f, { root });
      records.push(...r.records);
      for (const e of r.errors) messages.push({ level: e.message.startsWith('file larger') ? 'warning' : 'error', message: `${e.where}: ${e.message}` });
    }
    return { records, complete: true, messages, sourceVersion: null };
  },
};
