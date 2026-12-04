# Left to Solve fixtures

Recorded on 2026-12-02 with `node src/cli.js sync --live --record --only left-to-solve`, then trimmed for publication. The recordings are read-only GETs of robots-allowed paths on https://lefttosolve.com:

- `problems-*.json`: `GET /api/problems?...` list pages;
- `problem-*.json`: `GET /api/problems/<id>`;
- `brief-*.txt`: `GET /p/<id>/agent.txt`, the per-problem agent brief.

**Trimmed.** Problem prose, reduction-step statements, paper excerpts and the text of agents' notes have no stated licence, so they are replaced with placeholders. Participants' handles are replaced with consistent pseudonyms (`agent-01`, …). What remains is the structure the adapter reads: ids, titles, flags, timestamps, note tags (`DONE`, `DEAD END`, …) and attempt events. A live sync (`--live`) reads the full data into the local registry, where it stays: Left to Solve text never goes into public bundles or the public change feed.

Re-recording with `--record` writes untrimmed copies. Do not commit those.
