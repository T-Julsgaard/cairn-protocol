# Architecture

## Overview

```
 independent platforms                     Cairn (this repository)                          consumers
 ─────────────────────                     ───────────────────────                          ─────────
 TheoremDB API ──────┐                 ┌──────────────────────────────┐
 teorth/erdosproblems┤  read-only      │ adapters → validate (CRRP)   │   REST /api/v1 ──► apps, scripts
 formal-conjectures ─┤  adapters  ───► │ → content hash → ingest      │   MCP (stdio)  ──► AI agents
 CRRP folders/bundles┤  (fixtures by   │ → index (FTS5, identifiers,  │   CLI          ──► people
 local private repos ┘   default)      │   links, about) → matching   │   bundles      ──► mirrors/archives
                                       │ → clusters → views/context   │
                                       └──────────────────────────────┘
```

There are four layers, each in its own module. Each depends only on the layers to its left:

1. **Protocol core** (`src/core`, `protocol/`): schemas, canonical JSON, hashing and semantic rules. It has no storage and no I/O beyond loading schemas. A platform can use it alone.
2. **Registry** (`src/registry`): storage, ingestion, versioning, visibility, matching, clustering and context building.
3. **Integrations** (`src/adapters`): one module per source. Each returns CRRP records and is read-only toward the outside world.
4. **Interfaces** (`src/api`, `src/mcp`, `src/cli.js`): REST, MCP and the command line. These are thin layers over registry methods.

## Data flow of a sync

1. `syncAll` reads `config/sources.json` and calls each adapter's `fetch(config, {mode})`. The mode is `fixture` (default, no network), `live` or `record`.
2. The adapter returns `{records, complete, sourceVersion, messages}`.
3. `Registry.ingest` normalizes each record (JSON round-trip), validates it against the schemas and rules, and computes `content_hash`. It then does one of the following:
   - inserts the record (new);
   - updates it and stores a new row in `record_versions` (hash changed);
   - touches it (hash unchanged).

   Records whose id already belongs to another source are rejected (ownership guard). When `complete` is true, records the source no longer lists are marked `removed_at`; they are never deleted. Two snapshots are not trusted for removal: one in which every record was rejected (usually an upstream format change), and an empty one from a remote source that had records (usually an upstream glitch). Both fail the sync and keep the previous records. Emptying a local folder does remove its records, because the operator did it.
4. Derived indexes are rebuilt per changed record: `about`, `links`, `identifiers` and `records_fts`.
5. Statement matching is recomputed. Then curator decisions from `config/curations.json` are applied.
6. A `sync_runs` row records the counts, status and messages. A thrown adapter error is recorded as a failed run, and earlier data stays untouched.

## Matching and clusters

- **Candidate generation** uses blocking, so it stays near-linear: shared normalized identifiers, shared rare title or keyword tokens (blocks of at most 40), and explicit `same_as` / `possibly_same_as` links.
- **Scoring** (`compareStatements`):
  - A shared *problem* identifier (erdosproblems, wikidata, formal-conjectures, lean, palomar, oeis, …) scores 0.95.
  - A declared link scores 0.9.
  - Text alone scores at most 0.7. It combines unigram and bigram Jaccard similarity with keyword overlap, and is multiplied by 0.35 when the statements mention disjoint numeric parameters ("dimension 6" vs "dimension 8").
  - Shared bibliographic identifiers (doi, arxiv) are weak signals only.
- **Clusters** are connected components over confirmed matches or identifier/declared matches with a score of at least 0.9. Text-only matches are listed as "possible matches" with reasons and are never merged. Curator decisions (`confirmed` / `rejected`) survive recomputation.

## Agent context

`agentContext(id, {budgetTokens, focus})` builds a context for the whole cluster. It contains:

- status per source;
- possible equivalents;
- `already_explored` (failed, abandoned, refuted, blocked, superseded or partial process records, with lesson, scope and invalidators);
- evidence with a registry-computed assurance level;
- other investigations, open questions and next steps;
- source freshness.

The budget is split across sections (45%, 25%, 15%, 8% and the rest). Items are interleaved round-robin by source, so one large source cannot crowd out the others. Repeated text is removed. Items beyond the first two in a section are shrunk to a compact form. The response reports `estimated_tokens` (characters / 4), `truncated` and `omitted_records`.

## Decisions

| # | Decision | Alternatives considered | Reason |
|---|---|---|---|
| D1 | Node.js 26 with built-in `node:sqlite`, `node:http`, `node:test`; no npm dependencies in the core | Python + FastAPI; Node + Express + ajv + better-sqlite3 | One language for server, MCP and CLI; nothing to install; no supply-chain surface. SQLite 3.54 with FTS5 is built in. |
| D2 | SQLite + FTS5 as the registry store (the default in the brief, kept) | Postgres; a pure files + grep index | No server, portable, easy to back up. The registry is a rebuildable cache, so durability comes from the sources and bundles. |
| D3 | Write our own small JSON Schema (2020-12 subset) validator | ajv | Keeps zero dependencies. The schemas are standard, so any validator works for other implementers. Tests check every example against it. |
| D4 | Three record types; provenance as a mandatory envelope block | Four separate record families as in the H–AI M proposal | Provenance describes *every* record. A separate provenance record would need joins for every read and could become detached. Lineage goes in `provenance.derived_from` and `links`, and version history lives in the registry. |
| D5 | Architecture B (federation by shared records) plus a rebuildable reference registry (C-like) | A: one integrated platform; C alone | B fits independent platforms. The registry gives value before adoption (adapters), and because it can be rebuilt it does not become another silo. |
| D6 | Equivalence only via identifiers or recorded curator decisions | Embedding similarity; LLM judgement | Similar wording does not imply mathematical equivalence. Deterministic rules can be explained and audited. |
| D7 | Verification is reported, never computed. Assurance is a registry-side ladder | Trusting the source's own labels | Keeps the claim apart from its verification. AI-only review is capped by schema rules. |
| D8 | Private records are hidden by default in the API and MCP, and excluded from public bundles | Serve everything locally | An MCP response is sent to a model provider. Private research must be opted in explicitly (`--include-private`). |
| D9 | No bundled website; the REST API and MCP are the interfaces | A built-in web UI | Platforms and agents are the users. A web front end can be built on the REST API by anyone who needs one. |
| D10 | No embeddings in v0.1 | A local small embedding model | Deterministic matching already works for the identifier-rich sources. Embeddings stay an optional future addition (see ROADMAP) and are never needed for basic use. |
| D11 | Erdős statement texts are linked, not copied | Scraping erdosproblems.com | The site states no text license. `teorth/erdosproblems` (Apache-2.0) has the metadata only. |
| D12 | The formal-conjectures fixture is an Erdős-only subset of the 16 MB index | Committing the full file | Repository size. Live mode reads the full file. |

## Database schema

Migrations are in `src/registry/db.js`. They are append-only and recorded in `schema_migrations`.

- `sources`: adapter, config, last sync, success and error, version.
- `records`: current version of each record (canonical JSON), visibility, stub flag, removed_at.
- `record_versions`: every content hash ever seen, per record.
- `about`, `links`, `identifiers`, `records_fts`: derived indexes. `fts_map` (migration 4) maps each record id to its full-text rowid. `records_fts.id` is unindexed, so deleting by id scanned the whole index on every re-index and made ingest quadratic; with the map, a full fixture sync takes about 1.4 s instead of 5 s. `records_source_live` (migration 5) is a partial index of live records per source; it makes per-source counts index-only, and an agent context for one problem takes about 1 ms instead of 9 ms on the full fixture registry.
- `matches`: statement pairs with score, method, reasons and decision.
- `sync_runs`, `audit_log`: operational history.
- `change_log`: a monotonic sequence of record changes, written by triggers on `records` (migration 3). It backs the change feed. Timestamps were tried first and failed: two changes in the same millisecond could be skipped by a cursor, and a test caught it.

## Operations

- **Zero setup.** `serve`, `mcp`, `search`, `context` and `stats` fill an empty database from the recorded fixtures (offline) before they start (`bootstrapIfEmpty` in `src/adapters/index.js`). The database is a cache, so this is always safe. `--no-bootstrap` turns it off.
- **Health.** `GET /api/v1/health` answers from the database without counting records, so a supervisor can poll it cheaply. `node src/cli.js doctor` checks Node, the database and every source, and prints the next step.
- **Failure isolation.** A failing source never removes earlier data; its sync run is recorded as failed and `sync` exits non-zero. Live fetches retry network errors, timeouts, 408/425/429 and 5xx with backoff (honouring `Retry-After`) and fail at once on other 4xx. The timeout covers the whole body, and bodies over 25 MB are refused while streaming.
- **Freshness without downtime.** `serve --refresh 6h` re-syncs live sources in the background while the server keeps answering (`scheduleRefresh` in `src/api/server.js`). Runs never overlap, the minimum interval is 15 minutes, a failed source keeps its earlier records, and `/api/v1/health` reports the last run (failed sources as a count only, because a name could reveal a private source).
- **Shutdown.** SIGINT/SIGTERM stop accepting connections, let in-flight requests finish (at most 3 s), then close the database.
- **Damaged database.** `serve`, `mcp`, `sync`, `search`, `context` and `stats` open the database with `openRegistryResilient`: if SQLite reports the file as not a database or malformed, the file (and its WAL) is renamed to `<file>.corrupt-<time>` (kept, git-ignored) and a fresh database is filled from the sources; journaled contributions come back with it. `doctor`, `export` and `import` do not repair; `doctor` reports the damage.
- **Running unattended.** Run `serve` under a supervisor that restarts it, and poll `/api/v1/health`. A crash or kill loses nothing: every write is a transaction in a WAL database, local contributions are journaled to files first, and the next start carries on. Several processes (the server, a CLI `sync`, any number of MCP servers) can share one database file; writers wait for each other (`BEGIN IMMEDIATE`, 10 s busy timeout) and readers never block. A systemd example (on Windows, a scheduled task "at startup" with restart on failure does the same):

  ```ini
  [Unit]
  Description=Cairn research registry
  After=network-online.target

  [Service]
  WorkingDirectory=/opt/cairn
  ExecStart=/usr/bin/node src/cli.js serve --refresh 6h
  Restart=always
  RestartSec=5
  # Cairn binds to loopback only and answers only Host 127.0.0.1/localhost (DNS-rebinding guard).
  # Public deployment is out of scope for the prototype (SECURITY.md); a proxy would have to
  # rewrite Host and must never run with --include-private.

  [Install]
  WantedBy=multi-user.target
  ```

## Extending

- **New platform**: add `src/adapters/<name>.js` exporting `{name, description, fetch}`, register it in `src/adapters/index.js`, record fixtures with `--live --record`, and add a source entry. See docs/INTEGRATIONS.md.
- **New record field**: add it as optional in a minor protocol version, or use `ext` with a namespace.
- **New discipline**: `subject.discipline` exists. Nothing in the registry is specific to mathematics except the vocabulary of identifier schemes and formalization systems.
