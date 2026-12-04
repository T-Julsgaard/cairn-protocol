# Testing

## How to run

```powershell
npm test                                   # 86 tests, node:test, about 15 s, no network
node src/cli.js validate protocol/examples # validate records on disk
node scripts/agent-demo.js                 # scripted agent workflow over real MCP stdio
node scripts/agent-demo.js --include-private
```

The tests use in-memory SQLite databases and recorded fixtures. They make no network calls, need no API keys, and never read the private sibling repositories. Local-research behaviour is tested against the **synthetic** sample in `fixtures/local-research-sample/`.

## What the suite covers

| Area | File | Tests |
|---|---|---|
| Canonical JSON, content hash | `protocol.test.js` | key order and number canonicalisation; the hash ignores key order and `retrieved_at` but not content; a hash mismatch is an error |
| Schemas | `protocol.test.js` | every example validates; every schema has an `$id` and resolvable refs; unknown top-level fields are rejected, while `x-` and `ext` are accepted; id pattern |
| Semantic rules | `protocol.test.js` | negative outcomes need a reason; AI review can never become formal verification or human review; formal verification needs a named checker and no `sorryAx`; a newer minor version warns, a different major version errors; for newer minors, unknown enum values and fields are kept as warnings while structural errors still fail |
| Migrations | `registry.test.js` | applied once and idempotent; survive reopening an on-disk database |
| Ingestion | `registry.test.js` | idempotent re-sync and versions tracked by hash; complete snapshots mark missing records removed but keep them; ownership guard between sources; invalid records rejected with messages; a failing adapter keeps earlier data and records the failure |
| Search | `registry.test.js` | FTS input is sanitised (no operator injection) |
| Matching | `registry.test.js` | numeric parameters block text matches ("dimension 6" vs "8"); shared problem ids are strong and shared citations weak; clusters merge only on identifiers or curator decisions |
| Visibility | `registry.test.js` | private records hidden by default and never exported publicly; private sources, their counts and hidden totals not disclosed to public viewers; public stubs reveal existence, not content; embargo expiry |
| Bundles | `registry.test.js` | export/import round-trip; tampering detected via `records_sha256`; curator decisions travel in `decisions.jsonl`, are hash-checked and never override a local decision |
| Incremental bundles | `registry.test.js` | a bundle `since` the previous one carries only the changed record, links `previous_bundle`, validates, applies as an update and removes nothing by itself; a later increment carries a removal as a hash-checked tombstone that marks (never deletes) the record |
| Signed bundles | `registry.test.js` | trusted Ed25519 signature accepted; untrusted key rejected when a signature is required; a changed manifest breaks the signature; unsigned bundle rejected when a signature is required |
| Change feed | `registry.test.js` | a second registry mirrors the first by polling small pages, including an update and a removal; private records never appear in the feed; nothing new after a full pull |
| Contributions | `registry.test.js`, `adapters-and-interfaces.test.js` | local namespace required; disabled by default; token required when enabled |
| Adapters | `adapters-and-interfaces.test.js` | yaml-lite shapes and refusals; HTTP client refuses non-allow-listed hosts and redirects off the list; adapters export `fetch` only; TheoremDB, research-records, Erdős, formal-conjectures and conjecture-search-template mappings (unlicensed source kept out of public bundles); formalization.yaml (synthetic): a sorry blocks formal verification, agent review stays AI review, models become `ai_agent` contributors; cross-source clustering by problem number |
| Left to Solve | `left-to-solve.test.js` | brief parsing (notes, dead-end section, attempt events, live agents; no section header leaks into a note); fixture sync with zero rejected records; prose linked, not copied; dead ends → failed process with `redistribution: none`; reductions; a reported Lean proof stays "not re-checked"; joins with Erdős and formal-conjectures by main theorem only (parts and variants stay separate); its dead ends reach the Erdős #64 agent context; nothing from it in a public bundle or the public change feed; only robots-allowed `GET`s on `lefttosolve.com`; reduction outcome rules |
| Onboarding and robustness | `onboarding-and-robustness.test.js` | an empty on-disk registry fills itself from fixtures exactly once (in-memory never); paged problem lists match the full list; `/api/v1/health` discloses no counts; `/llms.txt` and discovery links; schema ETag revalidation answers 304; a local source file extends the shared source config; a port clash, an invalid port and a non-loopback host fail with clear errors; MCP version negotiation, read-only annotations, `registry_overview` (no private sources), resources (guide and schemas; unknown or traversal URIs refused), malformed tool arguments; every source module parses; the API index answers at `/`; the HTTP client retries 503 and network errors but not 404, stops redirect loops, times out a stalled body and refuses an oversized stream; re-indexing keeps one full-text row per record (migration 4); an absent local folder is skipped on a fresh registry but reported after it had been synced; Retry-After in seconds or as a date, and backoff when it is absent; `--port 0` binds a free port and keeps the Host guard; `doctor` prints a checklist (or `--json`) and exits 1 with the fix; identifier search (Erdős numbers, `P2620`, arXiv ids with prefix or version, DOI links); record files with a byte-order mark or CRLF, and a bad JSONL line that costs only that line; an empty or wholly rejected snapshot keeps a remote source's records; the `before_you_start` prompt (workflow steps, no record text, recording step only when enabled); `sync --only` rejects unknown ids; a damaged database is set aside byte for byte and replaced, while other open errors still throw; an unknown CLI command exits 2; every MCP problem tool reports an unknown problem as an error with a hint, and `get_record` accepts identifiers |
| Agent context | `adapters-and-interfaces.test.js` | the response never exceeds the requested budget (300 to 6,000 tokens; 300 is the MCP minimum, and every fixture problem was also checked at 300, 450 and 700); at least one documented dead end is always included; both sources appear (round-robin); a public context leaks nothing private; MCP contexts name tools, not REST paths, in their hints |
| Prompt injection | `adapters-and-interfaces.test.js` | an injected instruction in a private note is hidden by default; when shown it travels only as quoted data under the untrusted-data notice and never reaches tool descriptions |
| REST | `adapters-and-interfaces.test.js` | endpoints, 404s, the DNS-rebinding guard (421 for a foreign Host), security headers |
| MCP | `adapters-and-interfaces.test.js` | initialize, tools/list, tools/call, unknown method and tool errors; newline-delimited JSON-RPC over streams with parse errors handled; `record_attempt` hidden unless enabled, rejects unknown problems and failed outcomes without a reason, stores private `ai_agent` records with `redistribution: none`, audits them, and the next agent context shows them |

## Measured agent-context sizes

Measured on 2026-12-02 against the full fixture sync (3,900 records with private sources). Tokens are estimated as characters ÷ 4 of the whole JSON response.

| Problem | Visibility | Budget | Tokens returned | Dead ends shown / documented | Evidence shown / total |
|---|---|---|---|---|---|
| APN (TheoremDB P2620 cluster) | public | 500 | 441 | 1 / 1 (+1 partial) | 0 / 4 |
| | public | 2,000 | 1,181 (everything fits) | 2 / 1 (+partial) | 4 / 4 |
| | with private | 500 | 441 | 1 / 42 | 0 / 221 |
| | with private | 1,000 | 941 | 1 / 42 | 1 / 221 |
| | with private | 2,000 | 1,958 | 6 / 42 | 3 / 221 |
| | with private | 4,000 | 3,918 | 16 / 42 | 10 / 221 |
| | with private | 8,000 | 7,641 | 32 / 42 | 23 / 221 |
| Erdős #45 cluster | public | 2,000 | 538 (everything fits) | 0 / 0 | 1 / 1 |
| | with private | 2,000 | 779 (everything fits) | 0 / 0 | 1 / 1 |

For comparison, the full problem view of the private APN cluster (every record, all fields) is about **446,000 tokens**. A 2,000-token context is therefore about 0.4 % of the raw material. The agent sees status from every source, the most relevant dead ends with their lessons and scope, and ids to fetch anything else.

Before this measurement the context builder overshot a 2,000-token budget by about 1 % and returned no dead end at a 500-token budget. Both were fixed: room is now reserved for the trailing fields, the fixed part shrinks at small budgets, and the first documented dead end is always included when it fits. The budget test was tightened to catch regressions.

## Agent workflow demo (public data)

`node scripts/agent-demo.js` starts the MCP server as a child process and talks JSON-RPC over stdio, exactly as an MCP client does:

```text
1. find_problems → 2 results (295 tokens)
   - crrp:theoremdb.org:apn-permutation-f256 [open] sources: theoremdb, cairn-examples; 2 process, 1 explored dead ends, 4 evidence
2. get_research_context(…, budget 2000) → 1251 tokens; status per source: theoremdb=open, cairn-examples=open
   - [cairn-examples] abandoned: Rank-one switching from quadratic APN seeds (illustrative) — Do not retry …
   - [theoremdb] partial: Classification and computational-search audit — Documented searches are restricted …
3. Before starting "quadratic switching permutation": search_research → 1 related process record (264 tokens)
   → 1 documented negative/partial result overlaps the plan: read its scope before repeating.
4. trace_provenance(crrp:example.org:evidence/apn6-permutation-exists) → platform "CRRP examples", license CC0-1.0, 1 version, hash sha256:779d575b…
```

The rank-one switching record is a labelled **example** record, not a research result.

`node scripts/agent-demo.js --record` adds step 5. The agent files a dead end with `record_attempt`, and the next `get_research_context` lists it under `already_explored`. This runs on a temporary copy of the database, so the real registry is unchanged; this was checked by counting `crrp:local.agent:` records afterwards.

## Text-matching safety check (labelled set)

`node scripts/match-eval.js` (about 35 s, public records only, read-only). Ground truth is the shared `erdosproblems` identifier; identifiers and links are stripped, so only text is scored.

| Pairs (erdosproblems × formal-conjectures) | same problem | proposals ≥ 0.5 | proposals ≥ 0.3 | top score, different problems |
|---|---|---|---|---|
| 1,253,967 | 1,027 | 0 (0 false) | 203 (0 false) | 0.207 |

Both sources publish boilerplate text: the statement is linked out, or lives in a Lean file. So this shows that templated wording causes **no false proposals**, not that text matching finds real equivalences. Recall on real statement text is still unmeasured.

## Not tested

- Live mode against the real APIs inside the test suite. Live sync was run manually once to record the fixtures, and tests replay them.
- The full 16 MB formal-conjectures index (tests use the Erdős subset).
- Concurrent writers to one database. SQLite WAL and `busy_timeout` are set but not stress-tested.
- Screen-reader testing beyond semantic HTML and labelled controls.
- Any Lean or prover behaviour. Cairn never runs provers, by design.
