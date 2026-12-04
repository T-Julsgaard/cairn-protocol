// Reading CRRP records from files: shared by `cairn validate` and the crrp-folder adapter,
// so both accept exactly the same folders.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const MAX_RECORD_FILES = 20000;
export const MAX_RECORD_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Record files under a folder (recursively), sorted: *.json and *.jsonl, skipping dot-entries,
 * symbolic links (never followed out of the folder) and bundle manifests.
 */
export function listRecordFiles(root) {
  if (!statSync(root).isDirectory()) return [root];
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.jsonl?$/.test(e.name) && e.name !== 'manifest.json') {
        if (out.length >= MAX_RECORD_FILES) throw new Error(`too many files under ${root}`);
        out.push(p);
      }
    }
  };
  walk(root);
  return out.sort();
}

/**
 * Parse one record file. A byte-order mark and CRLF line ends are accepted. In a *.jsonl file a
 * bad line is reported with its line number and the other lines are still read.
 * Returns { records, errors: [{ where, message }] }.
 */
export function readRecordFile(path, { root } = {}) {
  const name = root ? relative(root, path) || path : path;
  const size = statSync(path).size;
  if (size > MAX_RECORD_FILE_BYTES) return { records: [], errors: [{ where: name, message: `file larger than ${MAX_RECORD_FILE_BYTES} bytes, skipped` }] };
  const text = readFileSync(path, 'utf8').replace(/^﻿/, '');
  const records = [], errors = [];
  if (path.endsWith('.jsonl')) {
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      try { records.push(JSON.parse(line)); } catch (e) { errors.push({ where: `${name}:${i + 1}`, message: `invalid JSON: ${e.message}` }); }
    });
  } else {
    try { records.push(JSON.parse(text)); } catch (e) { errors.push({ where: name, message: `invalid JSON: ${e.message}` }); }
  }
  return { records, errors };
}
