# GOVERNANCE: maintenance, versioning, preservation, visibility, adoption

Status: proposal for Cairn and CRRP v0.1. Nothing here has been agreed with any other party. Nobody has been contacted. Anything about other platforms comes from `docs/RESEARCH.md` and is labelled there as verified or assumed. Cost figures are rough estimates with stated assumptions (section 9). Decision numbers (D1–D7) refer to the decision list in `docs/history/PROGRESS.md`; docs/ARCHITECTURE.md has a longer, separately numbered table.

## 1. Who maintains the formats

### 1.1 Options

The Human-AI Mathematics architecture page asks who should maintain shared record formats and names three candidates (SECOND-HAND, see `docs/RESEARCH.md` section 3.3). We add a fourth that the page does not name: a fresh multi-platform working group.

| Option | For | Against |
|---|---|---|
| Mathlib Initiative | Already maintains formalization.yaml (Apache-2.0). Trusted in the Lean community. Natural home for formal-side records. | Lean-centric. Informal and process records, and non-Lean platforms, are outside its present scope (inference). It has not been asked. |
| A working group tied to an institute (Isaac Newton Institute 2027 programme on evaluating AI work; future Simons Math+AI institutes) | Neutral, academic, time-limited, convening power. | Programmes end. It may not run software or answer issues after the programme. Funding and scope are not confirmed by us. |
| The projects themselves (TheoremDB, Palomar, qed.bot, NRR, ...) | They hold the data and will feel the costs. | Each has its own incentives. Several are single-operator. Risk of drift into one operator's format. |
| New small multi-platform working group with an open repository | Fits the current stage. Low cost. No single operator. Can later hand over. | No authority at the start. Depends on a few volunteers. |

### 1.2 Recommended path

Stage 0 (now): Cairn is a personal open-source project under Apache-2.0 (as set in `package.json`). The protocol is versioned in the same repository. Say clearly that CRRP is a draft, and the `urn:crrp` namespace is provisional and unregistered.

Stage 1: Move the protocol into its own repository, separate from the reference registry, with:
- an open repository and open issue tracker;
- an RFC process: any change to a schema starts as a short written proposal in the repo, with a comment period (suggest 30 days for minor changes, 60 days for anything that removes or changes meaning);
- two or more maintainers from different organizations as soon as they exist. Until then, one maintainer, who commits to the same process and records every decision in the repository;
- decisions by rough consensus, recorded with reasons. A maintainer cannot approve their own RFC alone once there are two or more maintainers;
- no single commercial operator holds the repository, the domain or the signing keys. Where a vendor must be used (for example GitHub), content is mirrored (section 4).

Stage 2 (only if adoption exists, see section 6): propose a transfer to a neutral body. Candidates to ask: the Mathlib Initiative for the formal-evidence parts; an institute working group for the whole; or a standards-style community group. Do this only after at least two independent platforms emit or read CRRP records. Until then, a transfer proposal would be premature.

Principles for any maintainer body:
1. The specification and schemas are open (Apache-2.0 for code, CC0 or CC BY for the specification text; the final choice is open, see section 10).
2. No platform needs the registry to use the protocol.
3. Reuse before inventing. Where another format already covers a field (NRR for negative results, Palomar for formal results, formalization.yaml for project metadata), CRRP maps to it and does not compete.
4. Everything the registry stores can be exported in a portable bundle.

## 2. Versioning policy

This matches the implementation: records carry `crrp: "0.1"`, validated as `^0\.[0-9]+$` (major.minor). Bundles carry the same field.

### 2.1 Rules

| Rule | Detail |
|---|---|
| Version format | `crrp` is `major.minor`. There is no patch level in the record. Editorial fixes to the specification text do not change the version. |
| 0.x may break | While the major version is 0, a minor bump may make breaking changes. Each breaking change is announced in a changelog and in the RFC, with a migration note, at least 60 days before the new minor is declared stable (proposed). |
| Minor versions add optional fields | From 1.0, a minor version may only add optional fields, add enum values, or relax a constraint. A major version may remove or change meaning. |
| Consumers ignore unknown extensions | Records may carry an `ext` object whose keys are `<namespace>:<name>` (enforced by the schema's `propertyNames` pattern). Consumers MUST ignore `ext` keys they do not understand. |
| Strict validators reject unknown top-level fields | The four schemas set `additionalProperties: false`, with `x-` prefixed keys allowed. A strict validator therefore rejects an unknown top-level field unless it starts with `x-`. Producers should put third-party data under `ext`, not at top level. |
| Enum values | New enum values (for example a new `evidence_type`) are a minor change from 1.0. A consumer meeting an unknown enum value should keep the record and treat the value as `other`/unknown (implemented in the reference validator: for a newer minor version, unknown enum values and fields become warnings and the record is kept). |
| Record versions | `version` on a record is the origin's own monotonic version. The registry also keeps content-hash versions. A changed record never overwrites an earlier version. |
| Deprecation window | A deprecated field stays valid for at least two minor versions (or 12 months if longer) after the deprecation notice and is listed in the changelog. Removal happens only in a major version (from 1.0). |
| Registered identifier schemes | The `identifier.scheme` list (wikidata, formal-conjectures, lean, palomar, erdosproblems, oeis, arxiv, doi, swhid, msc2020, url) is kept in `PROTOCOL.md`. Adding a scheme is a minor change by RFC. Private schemes use the prefix `x-`. |
| Namespaced extensions | `ext` keys use a namespace the author controls (a domain name). A namespace that proves useful across platforms can be promoted to the core schema by RFC. |
| Record id namespaces | `crrp:<origin namespace>:<local id>`. The origin namespace is a domain the platform controls, or `local.` for unpublished research. Local ids must stay stable across versions. |
| Content hash | `content_hash` is sha256 over RFC 8785 canonical JSON, excluding `content_hash` and `provenance.retrieved_at`. Changing the hash recipe is a breaking change. |
| Bundles | `manifest.json` and `records.jsonl` are versioned with the same `crrp` field. Old bundles must stay importable by newer registries within a major version. |

### 2.2 Compatibility test suite

Proposed. A conformance suite in the protocol repository: valid and invalid example records per schema, per version, with expected validator results. A platform claims "CRRP 0.1 compatible" if it passes. The repository already has three examples (statement, process, evidence) and a validator; a conformance suite is not yet written.

## 3. Registries of terms

- Identifier schemes: see 2.1.
- Technique tags in `process.method.techniques` use a controlled vocabulary in `PROTOCOL.md`. Changes follow the same RFC process.
- Link relation types (`rel`): enumerated in the common schema. New types are minor additions.
- Failure modes and outcome statuses follow the NRR concepts where possible. When NRR publishes a stable v1.0, review the mapping.

## 4. Long-term preservation

Goal: research records survive the disappearance of the platform that hosted them, and of the Cairn registry.

### 4.1 Layers

| Layer | Practice | Status in this repo |
|---|---|---|
| Records are plain files | Each record is one JSON document that validates against the schemas. Platforms and researchers keep them in version control (Git). | Native adapter `crrp-folder` reads such folders. |
| Portable bundles | Directory (or tar/zip) with `manifest.json` and `records.jsonl` (one canonical JSON record per line, sorted by id). Manifest holds `records_sha256` (sha256 of the exact bytes), counts, `visibility_ceiling`, origins, and optional `previous_bundle` for incremental bundles. | Export and import implemented (D2, bundle schema). Tests exist per `docs/history/PROGRESS.md`. |
| Content hashes | `content_hash` per record; `checked_fingerprint` ties verification to an exact object. | In the schema; verified by the registry's validators. |
| Mirrors | Anyone can host a bundle. Because bundles are self-describing, a mirror needs no special software. Mirror at least two independent hosts for each public bundle. | Process only; no mirror exists yet. |
| Archival deposit by record owners | Owners deposit public bundles in Software Heritage (as part of a Git repository; SWHID recorded in `repository.swhid`) and in Zenodo (which issues a DOI). The DOI is recorded as an `identifier` with scheme `doi`. | Fields exist. The registry does not deposit anything on anyone's behalf (it does not own the records). |
| The registry is a rebuildable cache | The SQLite registry can be deleted and rebuilt from source adapters and bundles. It is not the system of record (D2). | Implemented: sync runs rebuild state from sources. |
| Removal never deletes | If a source removes a record, the registry marks it stale/removed and keeps the last version. | Implemented. A hard-delete path for legal requests is not specified; see section 10. |

### 4.2 Practices to recommend to platforms

1. Publish a periodic public bundle (monthly or per release) at a stable URL.
2. Put the bundle in a Git repository so Software Heritage can archive it.
3. Deposit tagged releases in Zenodo for a DOI.
4. Keep original native ids in `provenance.origin.native_id` and the original URL in `record_url`, so a record can be traced back even if the host is gone.
5. State the license in each record (`provenance.license.spdx`, with `redistribution` set to full, metadata_only, link_only, none or unknown). The registry should honor it. Where the license is unknown, the adapter should default to metadata and a link, not the full text (proposed; check each adapter).

### 4.3 What the registry itself must do

- Never hold the only copy of anything. Public bundles are produced from public records only.
- Publish its own export on a schedule once it has a public deployment.
- Document how to rebuild from scratch (adapters + bundles + `config/curations.json`). Curator decisions (merge or split of problem clusters) are data too. Bundles carry them in `decisions.jsonl`, checked by `decisions_sha256` in the manifest, so a registry rebuilt from bundles reproduces the same clusters (implemented after this section was first drafted).

## 5. Public versus private research

This answers open question 3 of the proposal.

### 5.1 Visibility levels (implemented in the schema)

| Level | Meaning | Registry behavior |
|---|---|---|
| `public` | Anyone may read. | Included in public bundles, API and MCP. |
| `embargoed` | Public after `embargo_until`. | Hidden until the date; excluded from public bundles until then. |
| `restricted` | Visible to a named `audience`. | Not exposed outside the audience; not exported in public bundles. |
| `private` | Owner only. | Hidden by default in API and MCP; shown only with a local `--include-private` flag; excluded from public bundles (D4). |
| `public_stub` (flag) | A non-public record may announce that it exists: statement link, process kind, outcome status and contact, without content. | Lets others avoid silent duplication and ask for access. Default false. |

Local research folders are ingested as private. The registry's source-ownership guard prevents one source from overwriting another's records.

### 5.2 Trade-offs

| Public by default | Private or embargoed by default |
|---|---|
| Less duplicated effort. The KLS example in the proposal (three teams in days, largely duplicated) is the motivating case (SECOND-HAND). | Protects priority and credit for promising unfinished ideas. |
| Failures help others avoid dead ends. | Platforms and researchers may produce no records at all if public is forced (the proposal's own argument). |
| Easier to cite and check. | Allows safe use in labs, with unpublished or sensitive work. |
| Risk: premature exposure; misuse of half-formed claims. | Risk: duplication continues; knowledge is lost when owners stop. |

### 5.3 Recommended defaults

1. Opt-in publication. The protocol never publishes anything without the owner's act. The registry's contribution endpoint is off by default and token-gated.
2. Default level for new local research: `private`.
3. Public default for records that were already public at their source (TheoremDB, Erdős data): they keep `public` and their source license.
4. Offer embargo as the normal middle path: a fixed date or "on paper submission". An embargo must have a date (schema requirement).
5. Encourage `public_stub` for private work on well-known open problems, as a low-cost signal ("someone has tried approach X in scope Y; ask for details").
6. Attribution is part of every record: `provenance.contributors` with kind (human, ai_agent, organization, software), role, model, and `human_involvement`. Required attribution text goes in `provenance.attribution`. Registries must keep and display it.
7. A published stub or record gives the owner a citable, dated priority marker (`created_at`, content hash, and a DOI if bundled in Zenodo). This partly offsets the credit risk of sharing early. It does not remove it.
8. No record is ever required for participation. A platform can join as a reader only.

### 5.4 The "wrongful convictions" critique

The infrastructure report cites a NeurIPS 2026 paper title, "The Optimal Memory of Failure Is Lossy" (abstract-level reading only, ASSUMED to argue as the report summarizes): shared banks of failures can cause agents to give up on routes that were never really closed. A failed attempt in one scope is not a proof that a route is dead.

How CRRP addresses this (implemented in the process schema and registry logic):

| Risk | CRRP field or rule |
|---|---|
| Over-generalizing a failure | `scope` (coverage, restrictions, assumptions, parameters, `exhaustive`). The semantic rules warn when a failed, abandoned or refuted record has no scope coverage or restrictions. |
| Failure taken as impossibility | `failure_mode` separates `obstruction_proved` from `search_exhausted`, `resource_limit`, `tooling_limit`, `unpromising`. Only the first is a mathematical obstruction. |
| Stale conclusions | `invalidators` (what would reopen it), `revisit_if`, `untried_branches`. |
| Transfer to other settings | `applicability`. |
| Reason missing | The schema requires `reason` when status is failed, abandoned, blocked or refuted. |
| Agent confidence presented as fact | AI review can never reach `formally_verified` or `independently_reproduced`; AI-only evidence stays at `ai_reviewed` at most (D6). |
| Lessons that mislead | `lesson` is a short field. Agents are expected to read `scope` and `applicability` before acting on it (guidance for agent clients). |

What is not solved: nothing prevents a careless agent from skipping these fields and treating a summary as a verdict. The MCP interface wraps record text as untrusted data and should present scope with every negative result. Whether agents behave well is an empirical question for later testing (section 10).

## 6. When is a shared registry justified?

The stated preference is to build both the protocol and a reference registry now, so platforms get value without adopting anything. We evaluate it.

### 6.1 The argument for building the registry now

- Value without adoption. Adapters read public sources (TheoremDB, Erdős data, formal-conjectures) as they are. Agents get one query surface and a token-budgeted context. Nothing needs to change on the platforms.
- The protocol is better tested when it is used. Mapping real records exposed gaps that desk design would miss.
- A working registry is evidence for platform founders. It shows what a shared record format enables.
- The cost of a read-only index is low (section 9).

### 6.2 The risks

| Risk | Why it matters | Mitigation in this design |
|---|---|---|
| Becoming another silo | A registry that only Cairn writes, nobody else reads, adds one more database. | The registry holds no exclusive data. Everything is derived from sources or from bundles it can export. |
| Centralization | A single hosted registry becomes the default place and the single point of trust. | Rebuildable from sources; portable bundles; anyone can run their own instance (local-first, 127.0.0.1 only by default). |
| Maintainer burden | Adapters break when sources change. Ids, licenses and robots rules need upkeep. | Few adapters at first; fixtures and replay mode so tests do not depend on the network; adapters are modules others can write. |
| Premature standardization | A format built on two or three sources may be wrong. | Version 0.x with explicit breaking-change policy; `ext`; mapping to NRR and formalization.yaml instead of inventing. |
| Competing with a platform | TheoremDB could see it as duplication. | Read-only, attribution, source license preserved, links back to the source record. Talk to the operator before any public deployment. |
| Legal and licensing | Mixed licenses (CC0, CC BY, CC BY-SA, Apache-2.0, PolyForm Noncommercial, "unknown"). Some robots.txt files forbid AI training use. | `redistribution` level per record; metadata-only for unclear licenses; respect robots; no scraping of forbidden paths; Euler data is not to be copied without checking its non-commercial license. |
| Wrong merges | Treating two different problems as one would corrupt shared knowledge. | D5: only shared identifiers or curator decisions merge. Text similarity (capped at 0.7) only proposes. |
| Private data leakage | A shared registry can expose unpublished work. | Visibility levels; private excluded from public bundles; default hidden. |

### 6.3 Verdict

The preference is reasonable with conditions. The registry is justified as an index and a test bed, not as an institution. It would not be justified as a new place that must hold research (architecture C in the proposal), because that needs funding, moderation and governance that do not exist yet. The proposal's own triggers for a registry are "one format adopted by several projects" or "projects ask for a common deposit place". Neither has happened. So:

- Build and keep the reference registry as a local-first tool and a cache. This is architecture B plus an index.
- Do not run a public hosted registry that accepts deposits until at least two independent platforms or labs have expressed interest in depositing or reading CRRP records.
- A public read-only deployment of public records, as a static site and bundles, is reasonable earlier. It needs no accounts.
- Revisit after the first outside adopter. If no one adopts, the output is still useful as a personal research tool and a public example.

## 7. Approaching platform founders

These are recommendations only. Nobody has been contacted. Do not send a message without the owner's decision. Contacts in the table are from the cached research (names of operators are only in cited terms pages); no contact details were collected.

Common offer: a read-only adapter already exists or can exist, with attribution and license preserved, plus an open, versioned record format that costs the platform nothing to ignore. Common ask: permission and feedback, not adoption.

| Target | What to offer | What to ask | Low-effort first step |
|---|---|---|---|
| TheoremDB | The adapter already reads its public API and keeps `CC0-1.0` per record. Offer a mapping document and an optional export of TheoremDB records as CRRP bundles. Offer private-record and federation features it does not have. | Is read-only use of the public API at this rate acceptable? Are there rate limits? Would it publish an official export or a stable record schema? Is its terms text clear for redistribution? | Send the mapping table (`docs/RESEARCH.md` section 7) and a list of the endpoints we call. Ask for corrections. |
| Left to Solve | A read-only index of problems and graveyard notes (not `/api/desk/*`), with links back. In return its agents could look up related records elsewhere (the briefs already point at Palomar, so a lookup convention exists). | Would it add a CRRP link or a `crrp` export of `agent.txt` briefs? Confirm the allowed endpoints. | Propose a mapping from desk notes (`PLAN`, `TAKING`, `DONE`, `DEAD END`) to process records. |
| Palomar | Evidence records that point to Palomar id + version, and a problem-id crosswalk (Palomar identifies formalizations, not problems). | Would it accept a problem identifier or a `formalization.yaml` extension? Is an agent MCP planned? | Open an issue on its policy repo asking whether a problem crosswalk field is welcome. |
| Portolan NRR | A math profile: failure modes for lemma failure, exhausted search, formalization gap, Lean timeout. A CRRP-to-NRR mapping and test data. | License of the schema; plans for federation; whether it would host a math profile. | Read the GitHub schema, then propose a profile as a pull request or issue. |
| qed.bot | A reader of its CC BY JSON and MCP; mapping of its grades into `external_grade`; a source of process records it does not hold. | Official field definitions for grades A, V, F, D; stable bulk URL; whether it would link CRRP ids as aliases. | Use its public MCP reads (no key) to test the mapping. Share results. |
| formal-conjectures (Google DeepMind) | The adapter and a note about APN (no statement exists there). Statement ids stay Lean names. | Would it accept an APN statement contribution? Is `ProblemSpec` (planned metadata) a place for a CRRP id? | Share that the live `conjectures.json` is used; ask whether this is welcome. |
| Mathlib Initiative / formalization.yaml | A CRRP evidence record can embed or reference a formalization.yaml. Offer the `process:` extension idea from the proposal (its first step 1), mapped to CRRP. | Would it host or endorse an extension key? Interest in maintaining formal-side records? | Open an issue with a concrete `process:` example. Cached schema allows unknown keys. |
| conjecture-search-template authors (Human-AI Mathematics) | An export format for the ledger and portfolio, which the authors list as missing; per-claim provenance and certification records. | Whether the mapping in section 7 is faithful; interest in being co-authors of a format. | Write a ledger-to-CRRP converter and send them the output for one example. They also set the agenda for the format question, so a joint working group may start here. |

Sequencing suggestion: TheoremDB and Palomar first (they overlap most and have public data), then NRR (schema alignment), then the template authors (governance and standing), then others.

What not to do: do not ask any operator to adopt CRRP before the mapping documents and the conformance suite exist. Do not contact platforms that block automated access without reading their terms.

## 8. Adoption path

1. Readers first. Platforms need do nothing. Agents use the registry or MCP to read.
2. Exporters. A platform publishes a CRRP bundle (cheap: a script from its existing JSON). Cairn ships a converter template and a validator.
3. Consumers. A platform reads CRRP links from others.
4. Co-maintenance. Two or more platforms propose RFCs.
5. Neutral home (section 1.2, stage 2).

Success measures worth tracking: number of independent publishers of CRRP bundles; number of platforms that import them; number of external RFCs; number of external adapters.

## 9. Future costs (rough estimates)

All figures are order of magnitude and depend on assumptions that may be wrong. Prices change. None of this was measured on a deployed service.

### 9.1 Assumptions

- Read-mostly service. Public records only. No user accounts. Few concurrent users.
- Registry as SQLite with FTS5. The local database after a full sync is about 33.9 MB for about 3,900 records (measured in `data/cairn.db`; it includes the full-text index and version history). That is about 8.7 KB per record. The mix is mostly Erdős metadata (short records), so process-heavy records will be larger.
- Bundle size: not measured. Assume 1 to 4 KB per record in compressed JSONL (ASSUMED).
- Sync is deterministic code and uses no LLM tokens.

### 9.2 Storage

| Records | SQLite registry (about 8.7 KB each, measured scale) | Bundle JSONL (assumed 1-4 KB each) |
|---|---|---|
| 4,000 | about 34 MB (measured) | about 4-16 MB |
| 100,000 | about 0.9 GB (extrapolated; likely 0.5-2 GB with larger process records) | about 100-400 MB |

### 9.3 Hosting options

| Option | What it is | Rough cost | Notes |
|---|---|---|---|
| Local only (current) | Runs on 127.0.0.1 on the researcher's machine. | 0 | The default. No exposure. |
| Static bundles on GitHub Pages or similar | Public records as files plus a static site. | Free to a few dollars per year for a domain | Size limits of the host apply (ASSUMED; check). No server code, no search API; search done in the browser or via a prebuilt index. |
| Small VPS with the Node server and SQLite | Read-only API, MCP over HTTP (not built). | About 5-20 USD per month for a small instance (ASSUMED) | Needs TLS, backups, updates, rate limiting. The server is currently designed for loopback; a public deployment needs a security review and changes (see `SECURITY.md`). |
| Domain and DNS | | About 10-20 USD per year | |
| Backups | Bundles to a second host or object storage. | A few USD per month at 1 GB scale (ASSUMED) | |

A public deployment accepting contributions would add moderation and abuse handling costs not estimated here.

### 9.4 Maintainer time

| Activity | Rough time |
|---|---|
| Keeping adapters working (source changes, fixtures) | 2-6 hours per month per active source, more after a source's schema change (ASSUMED) |
| RFC review and issue triage once others participate | 2-4 hours per week |
| Release, changelog, conformance suite upkeep | 2-4 hours per month |
| Security updates (Node, dependencies; the core has zero npm dependencies by D1) | 1-2 hours per month |
| Founder outreach and community | Variable; the main time cost |

Total for a small active project: about 5-10 hours per week at the start, lower if the format stabilizes (ASSUMED).

### 9.5 Token costs for agents

Design target: a problem lookup returns a token-budgeted context of about 1,000 to 3,000 tokens per problem. The registry estimates tokens as characters divided by 4 (`ctx.estimated_tokens`). The actual sizes should be measured in the planned agent demo (not yet done).

| Case | Rough tokens | Rough cost at an illustrative 3 USD per million input tokens |
|---|---|---|
| One problem lookup through MCP (statement, top process records, overlaps) | 1,000-3,000 | about 0.003-0.01 USD |
| Reading one raw agent transcript for the same purpose | Often 50,000-500,000 tokens (ASSUMED; depends on the run) | about 0.15-1.50 USD |
| Reading a full platform page with all attempts | 5,000-50,000 (ASSUMED) | about 0.015-0.15 USD |

If an agent does ten lookups per working session, the registry context costs about 10,000-30,000 tokens. The saving is real only if the lookup prevents repeated work. This was not measured. The price used is a placeholder; check current pricing before budgeting.

Registry-side costs: zero LLM tokens in sync and matching (deterministic). Any future LLM-assisted curation (for example proposing equivalences) would add costs, and its output would stay "proposed" under D5.

### 9.6 Summary

| Scale | Hosting | Storage | Maintainer time | Token cost to agent users |
|---|---|---|---|---|
| Personal, local | 0 | tens of MB | a few hours per month | none for the registry |
| Public static site and bundles | 0-30 USD per year | under 1 GB | about 5 hours per month | 1-3k tokens per lookup for agents |
| Public API and MCP on a VPS | about 60-250 USD per year plus domain | about 1 GB at 100k records | about 5-10 hours per week with outside contributors | same |

## 10. Open questions

1. Specification license. CC0, CC BY or Apache-2.0 for the schema text? Unresolved.
2. Who is the neutral body, and will it accept the work? Nobody has been asked.
3. Hard deletion. The registry never deletes. What happens when a source or a person has a legal right to removal (for example personal data or a copyright claim)? A documented takedown procedure is needed.
4. Export of curator decisions: **resolved**. Bundles carry confirmed and rejected pairs in `decisions.jsonl` with the curator's name; imports keep local decisions. Still open: authenticating curators (signed bundles).
5. Signing. CRRP v0.1 has no signature field. NRR has `signature` and `signer`. Decide whether to add signed records (nanopublication style) and which key system to use (ATProto DIDs, or plain public keys).
6. Federation transport. Static bundles and feeds, OAI-PMH, ATProto or ActivityPub? Not decided.
7. Identifier minting. Should problems get a registry-minted id? Today, ids come from sources, and a statement without an external id gets a local one. Cross-platform stable problem ids (for example from qed.bot, Wikidata) may be a better answer; no consensus exists.
8. Unknown or restrictive licenses. For sources with no stated license (ProofAtlas, EinsteinArena, Bolzano) and for non-commercial (Euler) or share-alike (Principia CC BY-SA, OEIS) content, what may a registry redistribute? Current stance: metadata and links only unless a license clearly allows more. Legal review is not done.
9. AI-training use. Several sites signal `ai-train=no` in robots.txt. A public index that feeds agents may sit near that line. Needs a stated policy.
10. Whether agents use negative records safely. The scope and invalidator fields exist, but nobody has measured whether agents respect them. Needs a test.
11. Curator accountability. Who may confirm a problem merge, and how are disputes resolved? Today only the registry owner does.
12. Whether a math profile of NRR is a better home for process records than CRRP's own process type. This depends on reading the NRR schema (follow-up 1 in `docs/RESEARCH.md`).
13. How much of this governance is needed before there is a second participant. Possibly little. This document may be too heavy for stage 0 and should be trimmed to what is used.
