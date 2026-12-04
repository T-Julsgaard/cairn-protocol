# Integrations

Cairn connects to platforms through **adapters**. An adapter reads a platform's own format and returns CRRP records. Adapters are read-only toward the outside world: they issue HTTPS `GET` requests or read local files, and they write only to the local registry.

## 1. Adapter contract

```js
export default {
  name: 'my-platform',                     // referenced by config/sources.json
  description: 'One line for humans',
  async fetch(config, { mode }) {          // mode: 'fixture' | 'live' | 'record'
    return {
      records: [/* CRRP records */],
      complete: true,                      // true = this is the whole source; missing ids get marked removed (an empty or wholly invalid snapshot fails instead)
      sourceVersion: 'commit or ETag',     // optional, shown as freshness
      messages: ['skipped 3 rows: …'],     // optional, stored on the sync run
    };
  },
};
```

Start from `src/adapters/template.js`, a copy-and-edit template with a statement and an attempt mapping. A test keeps its output valid against its synthetic fixture. Register the adapter in `src/adapters/index.js` and add a source entry to `config/sources.json`. The registry does everything else: validation, hashing, versioning, ownership checks, indexing, matching and failure isolation.

Rules every adapter follows:

1. **Network only through `HttpClient`** (`src/adapters/http.js`). It enforces:
   - HTTPS only;
   - a per-adapter host allow-list, also checked on every redirect hop;
   - `GET` only;
   - a 30 s timeout that covers the whole response, body included;
   - retries with exponential backoff for network errors, timeouts, 408/425/429 and 5xx (honouring `Retry-After`); other 4xx fail at once;
   - at most 5 redirects;
   - a 25 MB response cap, enforced while streaming;
   - a minimum interval between requests (1 s by default, 1.5 s for TheoremDB);
   - an identifying User-Agent.

   In `fixture` mode (the default) it reads `fixtures/<adapter>/<name>` and never touches the network. In `record` mode it fetches live and overwrites the fixture.
2. **Ids are stable and namespaced**: `crrp:<platform domain>:<native id>`. The registry rejects an id that already belongs to another source.
3. **Never invent verification.** Map only what the source states. Keep the source's own grade verbatim in `verification.external_grade`. When a mapping is a heuristic, say so in `ext["cairn:mapping"]`.
4. **Respect licenses.** Set `provenance.license` per record. If the text has no stated license, link to it (`statement.text` = short pointer + `identifiers[].url`) instead of copying it. The one exception is text a platform publishes specifically for agents to read, such as Left to Solve's desk notes. It may be stored for local agent context only if it is marked `redistribution: none`. Public bundles and the public change feed carry only `redistribution: full` records.
5. **Local folders**: resolve every path with a guard that stays inside the configured root (`safeJoin`), skip symlinks, and default to `visibility: private` with `redistribution: none`.

## 2. Existing adapters

| Adapter | Source | Access | License of data | Records produced |
|---|---|---|---|---|
| `theoremdb` | TheoremDB public API (`api.theoremdb.org`) | `GET /v1/meta`, problem directory (offset pages of 100), `/v1/statements/<slug>`, project search | CC0-1.0 (stated by TheoremDB) | statements; attempts and traces → process (`partial` when the text reports a negative or restricted result); claims and artifacts → evidence (`self_reported`/`unverified`, TheoremDB evidence grade kept as `external_grade`) |
| `erdosproblems` | `teorth/erdosproblems` `data/problems.yaml` (raw.githubusercontent.com) | one file | Apache-2.0 (metadata only) | 1,221 statements with `erdosproblems` and `oeis` identifiers. Status = mapped value + the raw site status in `status_history`. The statement text is a link to erdosproblems.com, which states no text license. |
| `formal-conjectures` | `conjectures.json` published by google-deepmind/formal-conjectures (GitHub Pages) | one file | Apache-2.0 | one statement per Lean module, with a `formalizations[]` entry per declaration. Each `@[formal_proof]` → evidence `formal_proof` / `formally_verified` *as reported by formal-conjectures*, environment `lean4`. |
| `conjecture-search-template` | `research/program/ledger.yaml` and `portfolio.yaml` of a conjecture-search-template repository (raw.githubusercontent.com, pinned commit) | two files | not confirmed: `NOASSERTION`, `metadata_only`, so the records are kept out of public bundles | ledger nodes → statements (open/proved/refuted → open/proved/disproved; `depends_on`, `bounded_by`, `assumes` → links); `proofs[]` → evidence `written_proof`, `self_reported` (review files listed, not graded); `refuted_by` → refuting evidence; portfolio routes → process `approach` (`blocked` + `blocker`, `reopen_if` → `revisit_if`, `next` → next step; `closed` → `abandoned`, marked as a heuristic). Statement texts stay in the project's `modules/` and are not copied. |
| `formalization-yaml` | a Lean project's `formalization.yaml` (v0.4, mathlib-initiative) at a pinned commit (raw.githubusercontent.com) | one file | `project.license` if parseable, else `NOASSERTION` / `metadata_only` | `alignment.statements[]` → statements with `formalizations[]` (fidelity `variant` when divergences are declared); `status.main_results[]` → evidence `formal_proof`: *formally verified (as reported)* only with zero sorry, no `sorryAx` and a comparator config, otherwise mapped from `review.status` (agent-reviewed → `ai_reviewed`, peer-reviewed → `human_reviewed`); `automation.methods[]` → one process record with models as `ai_agent` contributors and cost in `resources.note`. Tested on a **synthetic** fixture only. No real instance is configured in `sources.json`, so synthetic data never reaches the registry. |
| `left-to-solve` | Left to Solve (`lefttosolve.com`), robots-allowed paths only: `GET /api/problems?…` (list pages of ≤ 100), `/api/problems/<id>`, `/p/<id>/agent.txt` (the per-problem agent brief). Never `/api/desk/*` or `/api/verdict` (robots-disallowed); a test asserts this. | configured queries and problem ids; 1.5 s between requests | Apache-2.0 applies to merged pull requests only. Problem prose and desk notes state no licence: statements, reductions and the solution are `metadata_only`; note text is stored with `redistribution: none` (local agent context only). Neither leaves the registry in public bundles or the public change feed. | list items and problem records → statements (prose linked, not copied; Lean declaration in `formalizations[]`; `kind` open/known → open/proved; a listed solution → proved/disproved). A main theorem such as `Erdos64.erdos_64` gets strong `formal-conjectures` and `erdosproblems` identifiers; parts, variants and steps get only a weak `x-formal-conjectures-declaration` id, so they never merge with the whole problem. Solution → evidence `formal_proof` / `formally_verified` *as reported by Left to Solve* (Lean kernel check in its CI, standard axioms), not re-checked. Reduction steps → one `approach` per reduction (any step refuted → `refuted`, all solved → `succeeded`, any blocked → `blocked`, else `active` with open steps as `untried_branches`). Brief notes → process records by tag (`DEAD END` → `attempt`/`failed`, `PLAN` → `approach`/`planned`, `TAKING` → `attempt`/`active`, `DONE` → `finding`/`succeeded`, `SOLVED ELSEWHERE` → `literature_review`; untagged notes in the dead-end section count as dead ends). The live attempt list → one aggregate `attempt` per problem with release-reason counts. |
| `crrp-feed` | another CRRP registry's `GET /api/v1/changes` over HTTPS (host allow-listed) | full snapshot each sync, paged by `next_cursor`; removals propagate | each record keeps its own `provenance.license` | records are taken as published, `content_hash` is recomputed locally; the feed only ever serves what the other registry shows public viewers. Tested with a mocked `fetch` against a second in-memory registry. No instance is configured in `sources.json`. |
| `crrp-folder` | any folder of `*.json` / `*.jsonl` CRRP records | local read | per record | records as they are (native CRRP) |
| `research-records` | a repository using a `research/records/{approaches,experiments,claims,…}` layout (APN case study) | local read | as configured (`MIT` for the APN repo) | see §3 |
| `markdown-notes` | a folder of Markdown notes | local read | as configured | one process record per note (summary = first paragraph), classified from the file name (`*status*` → literature_review, `*plan*`/`*queue*`/`*decision*`/`*next*` → next_step, `*progress*`/`*phase*`/`*attack*` → attempt, `*verif*`/`*proof*` → finding, a TODO near the top → open_question, else attempt) plus a statement declared in the source config |

Synced from fixtures (2026-12-02): 3,486 public records (theoremdb 205, erdosproblems 1,221, formal-conjectures 1,844, left-to-solve 201, CRRP examples 3, conjecture-search-template worked example 12). Private local sources add their own records on the operator's machine only.

The left-to-solve fixture (recorded 2026-12-02) holds 100 of 2,068 Erdős list items, the 3 APN search hits and 3 full problems with briefs (Erdős #64, Erdős #4, the Bellini APN conjecture). It yields 103 statements, 97 process records (12 dead ends, 10 `DONE` findings, 4 plans, 64 reductions, 2 aggregated attempt lists and others) and 1 reported Lean proof.

### Cross-source joins found automatically

- `erdosproblems:<n>` connects teorth/erdosproblems, formal-conjectures (via the module's `erdosproblems` identifier) and private local notes that declare the number. This gives 1,033 identifier matches.
- Left to Solve ids are formal-conjectures theorem names, so its main Erdős theorems join the erdosproblems and formal-conjectures records automatically (117 identifier matches on the fixture). An agent asking about Erdős #64 gets Left to Solve's dead ends in the same context.
- TheoremDB P2620 (`apn-permutation-f256`) ↔ local APN repository: **curator-confirmed** in `config/curations.json`. The texts are similar, but text alone never merges problems.
- The CRRP example statement links `same_as` TheoremDB, so the declared link produces the match.

## 3. Case-study adapter: `research-records` (APN repository)

| Local record | CRRP | Notes |
|---|---|---|
| `approaches/A*` | process `approach`, or `reassessment` when the title says so | `outcome.status` from `disposition`: active, abandoned, superseded, failed, succeeded (heuristic, marked in `ext`) |
| `experiments/E*` | process `experiment` | `failed` when the outcome text matches negative wording. `duplication_guard` → `lesson`, the most useful field for agents. `scope` from the stated restrictions. |
| `claims/C*` | evidence | Agent audits → `ai_reviewed`, never higher. Independence comes from what the auditor saw. |
| `loose_ends` `L*` | process `open_question` | |
| tasks | process `next_step` | |
| `H-*` hypothesis mentions | **skipped** | They are references inside notes, not standalone records. The skip count is reported in the sync messages. |

Every record is `private`, with `redistribution: none` and no public stub. The API and MCP hide them unless the operator starts them with `--include-private`. `exportBundle` never includes them in a public bundle.

Local folders are configured in `config/sources.local.json`, which is git-ignored, so the paths and names of private projects never enter the repository. It has the same shape as `config/sources.json`, and `sync` merges the two:

```json
{ "sources": [ { "id": "local-notes", "adapter": "markdown-notes", "name": "My notes (private)", "default_visibility": "private",
    "config": { "path": "../my-research-notes", "namespace": "local.notes", "statement": { "title": "My problem (local research)", "text": "…", "status": "open" } } } ] }
```

`fixtures/local-research-sample/` is a **synthetic** miniature of this layout, used by tests. It includes a prompt-injection string to check that record text is treated as data.

## 4. Sources researched but not integrated (yet)

| Source | Why not (yet) | Path to integration |
|---|---|---|
| qed.bot / Palomar | No public bulk API found; terms unclear | Keep its ids as `identifiers` (`palomar`, `qed.bot`); add an adapter once the API terms allow it |
| UnsolvedMath (Hugging Face dataset) | 0 rows for APN; dataset licence and size need review | A `jsonl` adapter is about 50 lines; the format maps to statement records |
| `formalization.yaml` instances | The adapter exists and is tested, but no real project instance has been reviewed and configured yet | add a source entry with `repo` and `commit` for a project that publishes one |
| Wikidata | No APN item; Erdős coverage is thin | identifier-only enrichment (`wikidata` scheme) |
| erdosproblems.com statement text | No stated text license | link only (D11) |
| Lean/Mathlib directly | Building or running Lean is out of scope; we never check proofs | consume `formal-conjectures`' published index instead |

## 5. How a platform adopts CRRP (cheapest first)

1. **Publish identifiers.** Add external ids (`erdosproblems`, `wikidata`, `formal-conjectures`, `oeis`, `doi`) to your statements. This alone lets registries join your records with everyone else's.
2. **Export a folder or bundle.** Write CRRP JSON files into a public git repository, or publish `records.jsonl` + `manifest.json`. `crrp-folder` and `importBundle` read them as they are. No API needed.
3. **Expose `/.well-known/crrp.json`** with a link to your bundle or API, so crawlers find it.
4. **Record negative results as process records** with `scope`, `lesson` and `invalidators`. This is the part no platform currently shares in a reusable form.
5. **Report verification honestly.** Separate the claim from its verification, name the checker and environment, and keep your own grade in `external_grade`.
6. Optional: offer the reference MCP server (or the same tool names) to agents. With `--allow-recording`, agents can file their own attempts as private process records (`record_attempt`), which an operator can later review and publish as a bundle.

### The smallest useful pair of records

A platform can start with two records per problem: the statement, and one process record for each documented dead end. Both are complete and valid as shown; the test suite validates every example marked like these. Replace `example-platform.org` with a domain you control.

<!-- crrp-example -->
```json
{
  "crrp": "0.1",
  "type": "statement",
  "id": "crrp:example-platform.org:problem/42",
  "title": "Existence of an APN permutation in dimension 8",
  "statement_kind": "open_problem",
  "statement": { "text": "Is there a permutation of F_2^8 with differential uniformity 2?", "format": "text" },
  "identifiers": [{ "scheme": "theoremdb", "value": "P2620" }],
  "status": { "value": "open", "as_of": "2026-12-01", "reported_by": "example-platform.org" },
  "provenance": {
    "origin": { "platform": "Example platform", "record_url": "https://example-platform.org/problems/42" },
    "license": { "spdx": "CC-BY-4.0", "redistribution": "full" }
  },
  "visibility": { "level": "public" }
}
```

<!-- crrp-example -->
```json
{
  "crrp": "0.1",
  "type": "process",
  "id": "crrp:example-platform.org:attempt/42-switching",
  "title": "Switching from quadratic APN seeds",
  "process_kind": "attempt",
  "about": ["crrp:example-platform.org:problem/42"],
  "summary": "Applied rank-one switching to every known quadratic APN function in dimension 8.",
  "lesson": "Switching quadratic seeds did not produce a permutation; it does not exclude non-quadratic seeds.",
  "scope": { "coverage": "All quadratic APN functions listed in the 2025 tables, rank-one switches only.", "exhaustive": true },
  "outcome": {
    "status": "failed",
    "reason": "No switch of a listed seed is a permutation.",
    "failure_mode": "search_exhausted",
    "invalidators": ["A quadratic APN function in dimension 8 missing from the tables"],
    "untried_branches": ["Rank-two switching", "Non-quadratic seeds"]
  },
  "provenance": {
    "origin": { "platform": "Example platform", "record_url": "https://example-platform.org/attempts/42-switching" },
    "contributors": [{ "name": "search-agent-7", "kind": "ai_agent", "role": "agent" }],
    "license": { "spdx": "CC-BY-4.0", "redistribution": "full" }
  },
  "visibility": { "level": "public" }
}
```

Shared identifiers such as `theoremdb: P2620` are what let a registry join your problem with the same problem elsewhere. Scope, lesson, invalidators and untried branches are what make a dead end useful to the next agent: they say exactly what was ruled out and what was not.

Validating before you publish:

```powershell
node src/cli.js validate path\to\records
curl.exe -X POST --data-binary "@record.json" http://127.0.0.1:8787/api/v1/validate   # while serve runs
```

The schemas in `protocol/schemas/` are plain JSON Schema (draft 2020-12) with `urn:crrp:0.1:*` ids, so any validator that is given all five files can check records too.
