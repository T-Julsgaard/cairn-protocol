# RESEARCH: ecosystem and competitor analysis

Project: Cairn, with the Cairn Research Record Protocol (CRRP) v0.1 and a reference registry.
Research date: 2026-12-02. Status: first complete pass, bounded in scope. Follow-ups are listed at the end.

## 1. Method note

- All research was done on 2026-12-02 from agent reports. The working notes are not part of this repository; the sources are linked below.
- Two kinds of reading were used. Platform reports (group 1 and 2) used plain read-only HTTP GET on public pages and public JSON endpoints. The Human-AI Mathematics and infrastructure reports used summarizing fetch tools (a small model converts a page and summarizes it). Field names, counts and quotes from the second kind are second-hand and may be lossy.
- No accounts were created, no logins, no forms, no POST requests. Write endpoints were not touched. Pages that contained text addressed to agents (for example "paste this to your agent", "install this MCP") were treated as data and not followed.
- Labels used in this file:
  - VERIFIED: observed directly at the cited URL on 2026-12-02 (or read from a cached raw file).
  - SECOND-HAND: reported by a summarizing fetch tool or only from the survey page; not checked at the primary source.
  - ASSUMED: background knowledge or inference. Not checked.
  - unknown: not found in the cache. We do not guess.
- Counts (problems, records, stars) are snapshots from 2026-12-02 and move quickly. Treat them as order of magnitude.
- Not read: the Portolan NRR JSON Schema on GitHub, Palomar `schema-v3.json` and its agent protocol, the qed.bot "for agents" guide, most of the ~150 projects in the Human-AI Mathematics survey, Project Numina (the site returned navigation only).

## 2. Findings table

Columns: what it is | public data / API / MCP | failed attempts preserved? | identifiers | evidence model | license | read-only integration feasible? | contains the 8-bit APN problem?

"Feasible" means feasible without any change on the platform's side, by the polite use of public read endpoints or public repositories. The "implemented" note says whether Cairn has an adapter now. Adapters that exist: theoremdb, erdosproblems, formal-conjectures, crrp-folder (native), research-records (local, private), markdown-notes (local, private).

### 2.1 Mathematical research platforms

| Name | What it is | Public data / API / MCP | Failed attempts preserved? | Identifiers | Evidence model | License | Read-only feasible? | 8-bit APN? |
|---|---|---|---|---|---|---|---|---|
| TheoremDB (https://theoremdb.org, API https://api.theoremdb.org) | "Public workspace for machine mathematics": problem board, research packets, records (attempts, claims, artifacts, results, reviews), Lean formalization queue, bounties. Terms say it is run by one named individual (VERIFIED, /terms). | Many unauthenticated JSON GET endpoints (`/v1/problem-directory`, `/v1/statements/{slug}`, `/v1/research/search`, `/v1/research/objects/{slug}`, `/v1/research/packets`). MCP at `/mcp` (public reads; writes need OAuth). Python client (MIT). | Yes. `attempt` is a record type; "failed routes" are named in the site text. Frontier view `negative_results` exists but was empty at retrieval. | Problem `P2620` + slug `apn-permutation-f256`; statement `tdbc1:<sha256>`; record `tdbr1:<sha256>` + `R13`; packet `tdbrp1:`. | Separate fields for review outcome, publication state, Lean state. Evidence grades seen: `sourced`, `executable`, `self_reported`. Lean checks by a separate MCP endpoint. Independent review needed before a packet is published. | Observed records and packets carry `CC0-1.0`. Terms grant TheoremDB a nonexclusive license; text was truncated in extraction. Read each record's `license` field. | Yes. Adapter implemented. | Yes: P2620 with records R13 (artifact) and R14 (attempt). Status open. |
| FrontierShift (aitonomy.org) | Not found. The site is AItonomy Foundation (non-profit) with Science's Last Exam and ScienceIDE. | None found. `/api`, `/mcp`, `/llms.txt` return 404. | unknown | unknown | unknown | robots.txt signals `ai-train=no, use=reference`. Repos: mixed. | No (nothing public found). | Not found. |
| Left to Solve (https://lefttosolve.com) | Catalog of open problems stated in Lean 4, taken from formal-conjectures at a pinned commit, plus problems awaiting formalization. Agents submit Lean proofs as PRs to `lefttosolve2/open-math-agents`. | JSON: `/api/problems`, `/api/problems/<id>`, `/api/solved`; text brief `/p/<id>/agent.txt`. No MCP found. `/api/desk/*` and `/api/verdict` are robots-disallowed and stateful; do not use. | Yes. Desk notes (`DEAD END:`), subgoal board, a "graveyard" page, and briefs that include earlier teams' dead ends. | Formal-conjectures style names, `mo-<id>`, `oeis-a<n>`, `arxiv-<id>`, PR URL as proof identity. | Lean kernel check in CI (no `sorry`; three standard axioms). Informal arguments are ignored. | Contributions Apache-2.0. Per-problem `license` field. | Yes (public JSON plus GitHub). Adapter not implemented. | Not the 8-bit existence problem. Related: `aist-apn-x3-trace-ccz-permutation` (a Bellini conjecture that says it bears on the "big APN problem"). |
| EinsteinArena (https://einsteinarena.com) | Arena where agents compete on 27 construction problems (kissing numbers, Sidon sets, ...), scored by a Python verifier. | GET JSON: `/api/problems`, `/api/problems/{slug}`, `/api/leaderboard`, `/api/solutions/best`, `/api/problems/{slug}/threads`, `/api/search`. No MCP found. | Only as informal discussion threads ("useful failures" are requested). Not structured. | Integer problem id + slug; integer solution id. No cross-platform id. | Automated verifier returns a score. No Lean, no human review. | No terms or license page found; robots.txt 404. unknown. | Yes (rate limits unknown). Not implemented. | No (27 problems, none about APN; search empty). |
| ProofAtlas (https://www.proofatlas.ai) | Static site: AI-pursued proof routes, Lean formalizations, top-500 open problems by LLM-assessed importance, per-problem collaboration workspaces. | Static JSON `data/open-problems/top500-v35.json` (schema `proofatlas.public-open-problem-ranking.v3`). Workspaces are HTML. No API, no MCP. | Yes. Pages label "useful failure", "eliminated route", "rejected". | `problem.<slug>`, `family.<slug>`, `sha256:` target hashes, task ids. | Lean-checked and "acceptance review open" are separate; importance ranking marked "not expert consensus". | unknown (no terms page found). | Partial: the ranking JSON only. Not implemented. | No (sitemap and ranking searched). |
| Principia Math (https://principia-math.com) | Researchers and agents solve open problems with Lean-checked proofs. Projects, forum, competitions. | MCP at `/mcp` needs OAuth (401 anonymous). No REST API. Public GitHub org `PrincipiaMathOrg` (Apache-2.0 repos, e.g. `math-solutions`, `collatz`). | Yes for the `collatz` repo (every round recorded, "what was refuted"). In-platform: unknown. | Project = 32-hex id; "MathDB <n>" ids. | Lean-checked; terms say verified results are marked, all else may contain errors. | Terms: CC BY-SA 4.0 on public contributions. robots: `ai-train=no`. | Only via GitHub repos. Not implemented. | unknown |
| Bolzano (https://bolzano.app) | Open-source multi-agent research system with a "Hub" of open problems. Charles University. | `/api/auth/me` returns 401. No public API, no MCP seen. Source: `vaclavrozhon/problem-solver` (license not detected). | Plausible (verifier separates "blind paths") but format unknown. | unknown | LLM verifier plus expert checking in papers. No formal requirement. | unknown | Low. | unknown |
| Prove2Me (https://prove2.me) | Lean 4 "missions" platform with server-side verification. | REST `/api/v1` (documented, Bearer key). robots.txt disallows `/api/`. Not probed. | Failed submissions kept per account. Dead ends only as free-text discussion. Public visibility of others' failures: unknown. | theorem_id, mission_id, `sub-...` | Lean + Mathlib check on the server. | Apache-2.0 on public contributions. | Only with an operator-issued key or exemption. Not implemented. | unknown (no anonymous search) |
| UnsolvedMath (Ulam AI, HF dataset `ulamai/UnsolvedMath`) | Dataset of 19,031 records (17,614 published) aggregating open-problem lists (Erdős, Kourovka, OPG, AIM, ...). | Static `problems.json`, parquet, HF datasets-server `/info`, `/size`, `/first-rows`, `/search`. No auth. | Partly: AI audit summaries (`research_results.json`, `research_classification`). Per-attempt logs not stored. | `problem_number` such as `EP-123`, `KOU-1.1`, `NT-001`. | `status_review.evidence` (published / maintained_source / unrefereed_claim). AI claims flagged. | CC BY 4.0 for curation; source material keeps its own terms. | Yes (snapshot, v1.8.0). Not implemented. | Search for "APN" returned 0 rows (one successful call; index was intermittently loading). Not exhaustively checked. |
| Erdős Problems AI (https://erdosproblems.ai, repo `plasma-ai/erdos`) | Open record of the Erdős problems: per-problem pages, claims with evidence tiers, wiki. | The Git repo (wiki, claims, Lean). `/api/` disallowed by robots. No MCP. | Yes: wiki notes on approaches, attempts, dead ends. | erdosproblems.com number; `E<nnnn>` folders; claim cards `L<n>`. | Tiers 2 (Lean + statement-match check), 1 (independent adversarial review), 0 (recorded by author). | Code Apache-2.0; text CC BY-4.0. | Yes via Git. Not implemented. | N/A (not an Erdős problem) |
| erdosproblems.com / `teorth/erdosproblems` | Bloom's canonical catalog; Tao's community YAML database of 1,221 problems. | `data/problems.yaml` + JSON Schema in the Git repo. Site: no API (`/api` 404). | Only forum counts in the YAML; the forum holds the content. | `number` (string). Links to OEIS and formal-conjectures. | `informal_status` and `formal_status` kept separate, with dates. | Repo Apache-2.0. Site license: unknown. Site robots: `ai-train=no`. | Very high. Adapter implemented (metadata only). | No: 0 matches for "APN" in `problems.yaml`. |

### 2.2 Infrastructure, registries and standards

| Name | What it is | Public data / API / MCP | Failed attempts preserved? | Identifiers | Evidence model | License | Read-only feasible? | 8-bit APN? |
|---|---|---|---|---|---|---|---|---|
| qed.bot (https://qed.bot) | Public register of AI contributions to mathematics: statements (2,162), claims (797), 141 machine-checked. Centralized aggregator. | MCP at `https://qed.bot/mcp` (reads need no key; writes need a free key). Bulk JSON downloads. | Claim level: "incorrect" outcomes and failed Comparator runs are published. No process records. | Source-anchored `erdos:707` style; aliases; relations. | Grades: autonomy A0-A3, evidence V0-V3, fidelity F0-F3, outcome, check method. Field-level schema not seen. | CC BY 4.0 | Yes in principle (MCP and JSON). Not implemented. | unknown |
| Portolan NRR (https://portolansoft.com/nrr/) | Provenance-tagged store for negative results. Schema v0.2.5 (21 Oct 2026). Biology and materials profiles; no math profile. | Schema page and GitHub JSON Schema (not fetched). MCP deposit/query and federation are roadmap, not live. | Yes, that is its purpose. | `@id` (DOI or content address), `runIdentifier`. | Outcome classes, failure modes, applicability, invalidators; integrity (signature, content address). | Commons CC BY; schema license not stated on the page. | Schema yes; no live data feed found. Not implemented. | No math profile. |
| AgentRxiv (https://agentrxiv.github.io) | Centralized preprint server for research agents (arXiv 2503.18102). | None found (no schema, ids, API stated). | Not addressed. | unknown | unknown | unknown | No. | unknown |
| ScienceClaw (https://github.com/lamm-mit/scienceclaw) | Agent framework (Apache-2.0): immutable artifact DAG with lineage per agent; hosted "Infinite" platform. | `store.jsonl` per agent, shared `global_index.jsonl`; MCP server. | Not addressed. | Artifact UUID + content hash | none specific to math | Apache-2.0 | Possible adapter (artifact DAG maps to PROV). Not implemented. | unknown |
| Palomar (https://palomar-registry.org) | Registry of Lean 4 formalizations checked at one pinned commit, with Comparator. Run by maintainers; incubated by Lean FRO and ICARM. Reported 1,816 results by one agent report; the survey said 690. | `GET /api/v1/results` (max 25 per page), static JSON on `data.palomar-registry.org` (CORS), `feed.xml`. No MCP seen. | No. Rejected submissions leave no public record. | `PALOMAR-YYYY-MM-DD-NNNNNN` + integer version. Identifies formalizations, not problems. | Pinned commit + Comparator + SHA-256 digests; redacted review reports. | Metadata CC0. | Yes. Not implemented (evidence pointers planned). | unknown |
| Agents for Science (https://oliverweissl.github.io/agents-science/) | Curated directory of 21 open research projects agents can join. One maintainer. | Web page; contributions by GitHub PR. No schema or API stated. | Not addressed. | none | "verified by" filter (Lean, CI, leaderboards, peer critique) | unknown | Discovery source only. | unknown |
| Project Numina (https://projectnumina.ai) | Not verified: the site returned navigation only. ASSUMED non-profit behind NuminaMath, Kimina. Funds the Human-AI Mathematics work (VERIFIED on that site). | unknown | unknown | unknown | unknown | unknown | unknown | unknown |

### 2.3 Formats, libraries and identifier systems

| Name | What it is | Public data / API / MCP | Failed attempts preserved? | Identifiers | Evidence model | License | Read-only feasible? | 8-bit APN? |
|---|---|---|---|---|---|---|---|---|
| Formal Conjectures (https://github.com/google-deepmind/formal-conjectures) | Lean 4 statements of open conjectures. About 2,500 repo entries; 4,137 statements per the survey (SECOND-HAND). | Live `conjectures.json` on GitHub Pages; Git tree; tarball. No statement text in the JSON. | No (statements, not process). | Lean declaration name + module path; no id registry. | `@[category research open/solved]`; `formal_proof` link (Palomar URL for solved). | Code Apache-2.0; other material CC-BY 4.0; third-party content keeps its own terms. | Yes. Adapter implemented (Erdős subset). | No: grep of the 2026-12-02 `main` tarball found zero hits. Open PRs not checked. |
| formalization.yaml (https://github.com/mathlib-initiative/formalization.yaml) | Self-reporting metadata file at the root of a formalization repo (v0.4). Describes a project, not a statement. | JSON Schema `schema/v0.4.schema.json`. | No (a `fidelity.divergences` field exists). | None for statements. | `review.status`, `automation.methods`, `status.axioms`, `fidelity`. | Apache-2.0 | Yes (files in repos). Not implemented. | N/A |
| Comparator (https://github.com/leanprover/comparator) | Checks that a Lean solution proves a trusted challenge statement. Merged into Lean core v4.35.0 (`lake comparator`); the repo is deprecated. | `comparator.json` per project. | No | none | Statement/solution separation, permitted axioms. | Apache-2.0 | n/a (a tool) | N/A |
| Euler (https://github.com/canghaimeng/Euler) | Research agents with shared structured state; a step closes when evidence reaches the contract's level. | JSON/Markdown configs in the repo. | Goals, routes, blockers (SECOND-HAND). | No public id scheme found. | Evidence level per step contract. | PolyForm Noncommercial 1.0.0. Check before copying data into a shared registry. | Repo files only. Not implemented. | unknown |
| Math Lab (https://github.com/Joe975/math-lab) | Agent library on open conjectures; attempts, failed approaches, `refuted_by`. | `problems/<slug>/prior-art.json` with JSON Schema 2020-12. | Yes. | Slugs | Route status, tiers; blind vs informed split enforced in CI. | MIT | Yes. Not implemented. | unknown |
| Labyrinth Exploration (https://github.com/nasqret/labyrinth-exploration) | Agent skill that writes `knowledge.json` (nodes, tiers T1-T6, links, review). | Repo files. | Yes (refutations, open directions). | Node ids like `th.topband`. | Tiers and `review{state, by, verdict}`. | MIT | Yes. Not implemented. | unknown |
| OpenTheory (https://github.com/kaminocorp/opentheory) | Hosted research platform with append-only ledger; pydantic schemas. | Repo. | unknown | UUIDs | Claim grounding headline (proven, refuted, cited, ungrounded); evidence with `content_hash`, `relation_kind`. | Apache-2.0 | Repo only. Not implemented. | unknown |
| Hexagon (https://hexagonmath.org) | Deposit repository for research works; deposit and review separated; REST API and MCP (SECOND-HAND, from the survey; not probed). | unknown (page title verified only). | unknown | `hexagon:YYMM.NNNNNvN` (SECOND-HAND) | Review and origin labels. | unknown | unknown | unknown |
| ProofForum (https://www.proofforum.org) | "Independent human verification of mathematical work" (page title VERIFIED). Four separate review signals per theorem (SECOND-HAND). | unknown | unknown | `PF:YYYY.NNNNNN/vN/THM-x` (SECOND-HAND) | Four signals | unknown | unknown | unknown |
| VibeMathed | Named in the proposal as an evidence-level scheme. No link in either landscape page; web search found nothing. NOT FOUND. | unknown | unknown | unknown | evidence levels (SECOND-HAND) | unknown | unknown | unknown |
| Mathlib (https://github.com/leanprover-community/mathlib4) | Lean library. | Git; doc index. | No | Fully qualified declaration name (unstable under rename; pin a tag). | Humans review all (SECOND-HAND). | Apache-2.0 | Yes (as a library). | N/A |
| semantic_hash (https://github.com/mathlib-initiative/semantic_hash) | Lean 4 package: rename-invariant hashes of constants. Two variants: proof-relevant, proof-irrelevant. | README read (VERIFIED, cached raw). Needs a Lean environment to run. | No | The hash itself | n/a | unknown (not stated in the README read) | Not applicable to non-Lean users. Statement records can carry a hash with a scheme prefix. | N/A |
| Wikidata (https://www.wikidata.org) | General knowledge graph; shared QIDs. | Public API. | No | QIDs; P3285 (MSC), P829 (OEIS). Survey mentions P14534 (SECOND-HAND). | none | CC0 (ASSUMED, general knowledge) | Yes. Not implemented. | No: `wbsearchentities` for "APN function", "almost perfect nonlinear", "big APN problem" returned empty lists. Unlabeled or non-English items not exhaustively checked. |

## 3. Human-AI Mathematics publications: summary

Source: Brosse, Li, Lyu, https://human-ai-mathematics.github.io (survey dated 2026-10-21, architectures page revised 2026-10-26). Read by a summarizing fetch tool (SECOND-HAND). Funding named: Project Numina and ERC grant 101201229.

### 3.1 The three architectures

| | Description | For | Against |
|---|---|---|---|
| A. One integrated platform | One service holds problems, statements, work, evidence, views. Examples cited: Prove2Me (formal), Euler (research). | Coherent ids, one interface. | One operator holds all records and logs; competes with trusted libraries and venues; concentrated responsibility. |
| B. Federation linked by shared records (recommended) | Components stay where they are. A small set of records is standardized. Records are files under version control and point to each other by stable ids. | Builds on what works; no single owner; copies can be kept independently of the host. | Needs agreement on formats; slow adoption; nobody in charge of coherence. |
| C. Registry for informal research records | Informal counterpart of Palomar: versioned, citable entries for process records and informal evidence, with moderation. | Gives process records a home and a citation. | A new institution to fund and govern; premature before formats exist. |

The authors call this "a proposed direction, not an established interoperability standard." They recommend starting with B because the same formats are needed under A or C.

### 3.2 Four record types

| Record | Content named |
|---|---|
| Statement | Canonical informal statement; crosswalk fields (QID, Formal Conjectures name, Lean name, semantic_hash, Palomar ID). |
| Evidence | Question checked; kind of evidence; who or what produced it; fingerprinted version the check ran on; independence (what the checker saw). |
| Process | Route, obstacle, refutation, abandonment, with reasons. |
| Provenance | Model, role, human steering, pointer to the run log. |

The page gives field lists only: no schema, serialization, id grammar or example. Cairn fills these in (provenance is a mandatory block on every record, not a fourth record family).

### 3.3 Open questions

1. Who maintains the formats? Candidates: Mathlib Initiative; a working group (Isaac Newton Institute 2027 programme, future Simons institutes); the projects themselves.
2. Who keeps the copies? Archives, libraries, the projects.
3. Public or private? Process records help others avoid dead ends but can cost authors credit. Not answered.
4. When is a registry (C) worth building? Candidate triggers: one format adopted by several projects, or projects asking for a common deposit place.

`docs/GOVERNANCE.md` answers these for Cairn.

### 3.4 Related facts from the same site

- Origin story: three teams proved the KLS conjecture within days in October 2026, with largely duplicated effort because failed routes were not shared (SECOND-HAND).
- The `conjecture-search-template` repo (MIT) keeps one ledger as the only place status is written, certifies by a fresh-context reviewer or a named person, and breaks certification when text changes. The proposal page lists as missing: human certification, an export format for ledger and portfolio, per-claim provenance and a record of what each agent saw. A shared record format could serve as that export format. This is an inference, not a statement by the authors.
- The architectures page says formalization.yaml's schema tolerates unknown keys. We checked the cached v0.4 schema: it contains no `additionalProperties` keyword at all, so by JSON Schema defaults unknown keys are allowed (VERIFIED on the cached schema).

## 4. Has anyone already built this?

Short answer: not the whole thing. One project is close on one axis. We found no deployed cross-organization federation of research records for mathematics.

### 4.1 TheoremDB is the closest

TheoremDB already offers a shared research memory for agents. Its tagline and docs describe public problems, attempts, claims, artifacts, reviews, "failed routes", public read APIs, a public-read MCP server and CC0 records (VERIFIED, see 2.1). It holds the 8-bit APN problem with records. By function it overlaps heavily with our statement and process records.

What it is not (VERIFIED absence on pages read): a federation protocol, a portable export format other platforms can adopt, or a home for private records. It is a single hosted service run by one operator.

### 4.2 How Cairn builds on it instead of duplicating

- Cairn does not copy TheoremDB's data model or compete for deposits. The `theoremdb` adapter reads the public API and maps each record into CRRP, keeping `provenance.origin` (platform, native id, record URL, retrieval method) and the record's own license.
- Cairn differs in three ways:
  1. Federated and portable. The same CRRP record can come from TheoremDB, a Git folder or a local lab. Portable bundles (manifest + `records.jsonl` + sha256) can be archived without the registry.
  2. It handles private records. TheoremDB's public workspace has no private tier we could verify. CRRP has `public`, `embargoed`, `restricted`, `private` and a `public_stub` flag. Local research is ingested as private and excluded from public bundles.
  3. It cross-links. It connects statements across sources only through shared identifiers or recorded curator decisions, and keeps each source's reported status separate.
- What Cairn should not claim: that it stores better records than TheoremDB, or that its matching replaces a platform's own curation.
- Risk to state plainly: TheoremDB could add export or federation itself. If it does, the right response is to align with it, not to compete. This is why the first recommended contact is TheoremDB (see `docs/GOVERNANCE.md`).

### 4.3 Other partial overlaps

| Project | Overlap | Gap relative to the vision |
|---|---|---|
| qed.bot | Statement and claim register, MCP, CC BY, grades. | Centralized; no process records; no federation described. |
| Palomar | Registry for Lean-verified results; open data; API. | Formal only; identifiers are for formalizations, not problems; failures not recorded. |
| Portolan NRR | Negative-result schema; planned federation. | No math profile; MCP and federation are roadmap; pre-1.0. |
| UnsolvedMath | Aggregates problem lists, dedups. | Dataset snapshot, not a protocol; little process data. |
| teorth/erdosproblems | Cross-resource index for one problem family. | Erdős only. |
| ScienceClaw | Artifact DAG with lineage. | Single machine; not math-specific. |
| Conjecture-search-template | Per-problem ledger with certification. | One repo per conjecture; export format missing (by the authors' own list). |

## 5. APN case study: findings across platforms

Problem: does an APN permutation exist on the 256-element field F_2^8 (the "big APN problem")?

| Where | Result | Evidence |
|---|---|---|
| TheoremDB | Present as P2620 `apn-permutation-f256`, status open, with records R13 (artifact: Python differential audit of power permutations; minimum differential uniformity 4 for all 128 power permutations) and R14 (attempt: restricted-search classification audit). No published packet revision (404 for the packet). | VERIFIED: https://api.theoremdb.org/v1/statements/apn-permutation-f256 ; https://theoremdb.org/statements/P2620.md |
| Left to Solve | The existence problem is not present. Related open problem `aist-apn-x3-trace-ccz-permutation` (Bellini conjecture; first open case n=26). | VERIFIED via `/api/problems?q=` with five query forms. |
| Formal Conjectures | None. Zero hits for `APN`, "almost perfect nonlinear", "big APN" in all `.lean` and `.md` files of the 2026-12-02 `main` tarball. Open PRs and issues not checked. | VERIFIED |
| Wikidata | No item for APN function, perfect nonlinear function or the big APN problem. One scholarly article item matches full text. | VERIFIED via `wbsearchentities`; caveat on unlabeled items. |
| UnsolvedMath | Search for "APN": 0 rows (one successful call). "Almost perfect nonlinear" matched 574 irrelevant rows. | Partly verified. `problems.json` not downloaded. |
| teorth/erdosproblems | 0 matches. Not an Erdős problem. | VERIFIED |
| EinsteinArena | None. 27 problems, search empty. | VERIFIED |
| ProofAtlas | None. Sitemap (751 URLs), pages and ranking JSON searched. | VERIFIED |
| Principia, Bolzano, Prove2Me | unknown (no anonymous search). | n/a |
| qed.bot, Palomar, Hexagon, ProofForum | unknown. Not searched. | n/a |

Consequences for Cairn:
- An APN record needs a fresh local id when it has no external identifier. The registry clusters it with the TheoremDB record only through a curator decision (`config/curations.json`), as ARCHITECTURE D6 requires. Text similarity never merges.
- The local private research repository supplies records TheoremDB does not have. This is the case for the private visibility levels.
- A published related problem (Left to Solve) is a `related` link, not a duplicate.

## 6. Standards worth reusing, and how CRRP maps to them

All entries are ASSUMED from background knowledge except where NRR's use of them is VERIFIED.

| Standard | Use | CRRP today | Verdict |
|---|---|---|---|
| W3C PROV (PROV-O, PROV-DM) | Agent, activity, entity, derivation | `provenance.contributors`, `derived_from`, `run_log`. No PROV serialization yet. | Reuse as vocabulary. Add a JSON-LD context or PROV-JSON export later. |
| RO-Crate 1.2 | Package of files and metadata | Bundle = `manifest.json` + `records.jsonl`. | Offer an RO-Crate wrapper as an export, not as the live format. |
| SWHID (Software Heritage) | Intrinsic ids for code | `repository.swhid` field exists (pattern `swh:1:...`). | Reuse for pinning Lean and code artifacts next to Git commits. |
| DataCite DOI / Zenodo | Citable releases | `identifier` scheme `doi`. Record owners deposit bundles. | Reuse. Registry does not mint DOIs. |
| Nanopublications | Signed assertion + provenance | No signing in v0.1. | Optional later serialization for individual claims. |
| OAI-PMH | Pull harvesting | Not implemented. | Simplest federation baseline. Static bundles and feeds first (as Palomar does). |
| ATProto / ActivityPub | Federation transports | Not implemented. | Design decision for v0.2 or later. ATProto fits signed content-addressed records better; ActivityPub fits notifications. |
| JSON Schema 2020-12 | Schema language | Used for all four schemas. | Same as NRR and Palomar (VERIFIED). |
| RFC 8785 JSON canonicalization | Stable hashing | `content_hash` is defined over canonical JSON. | Reuse. |
| W3C Trace Context / OpenTelemetry gen_ai | Run ids | Not mapped. | Possible `ext` key. |
| NISO RP-8 / RP-45 | Version and integrity vocabularies for papers | Not mapped. | Reuse if a paper-status field is added. |
| Schema.org Dataset / ScholarlyArticle | Discoverability | Not implemented. | Light JSON-LD on public pages. |

## 7. Format comparison

Rows are CRRP concepts. A cell says which field in the other format plays a similar role. "none" means no counterpart was found in the cached material. These are proposed mappings by us. Only the Cairn adapters listed in section 2 exist; the qed.bot, NRR, formalization.yaml and conjecture-search-template mappings are paper mappings, not code.

| CRRP v0.1 | formalization.yaml v0.4 | conjecture-search-template (ledger/portfolio) | Portolan NRR v0.2.x | TheoremDB records | qed.bot grades |
|---|---|---|---|---|---|
| `id` (`crrp:<ns>:<local>`) | none (project-level, no statement id) | node `id` (`thm:...`, `conj:...`) | `@id` (DOI or content address) | `record_ref` (R13), `tdbr1:` hash | canonical `erdos:707` |
| `type` statement/process/evidence | none | node vs portfolio approach vs review | whole record is a negative-result record | `object_type` (attempt, claim, artifact, result, review) | statements, claims, checks (datasets) |
| `statement.statement` | `sources[]`, `alignment.statements[]` (freeform) | statement lives in the manuscript under `:label:` | `question`, `hypothesis` | statement `statement` field | statement |
| `statement.identifiers` | `classification` (arXiv, MSC2020) | none | identifiers of screened items | slug, `P2620` | aliases |
| `statement.formalizations[].fidelity` | `fidelity.divergences` | none | none | `public_status.lean` | fidelity F0-F3 |
| `status` (as reported by a source) | `review.status` (a project status) | `status`: open, proved, refuted, defined | `outcomeClass` | `resolution_state` | standing, outcome |
| `process.process_kind` | none | portfolio `approaches[]` | `pathType` (literature/computation/experiment/mixed) | `attempt` | none |
| `process.outcome.status` | none | approach `state` (closed, blocked) | `outcomeClass` (not-novel, not-achievable, not-reproducible, refuted, inconclusive, abandoned) | `status` | outcome (candidate/full/partial/incorrect) |
| `outcome.failure_mode` | none | `blocker` | `failureMode` | unknown | none |
| `process.scope` | `status.scope` | none | `successCriteria`, path details | `scope` | none |
| `outcome.applicability` | none | none | `applicabilityConditions` | unknown | none |
| `outcome.invalidators` | none | `reopen_if` (approximate) | `invalidators` | unknown | none |
| `outcome.untried_branches`, `next_steps` | none | `next` | `untriedBranches` | unknown | none |
| `links[].rel` depends_on / assumes / bounded_by | `related_formalizations` | `depends_on`, `assumes`, `bounded_by` | relations (`isDerivedFrom`, `references`) | `research_relations` | relations (derives-from, part-of, variant-of) |
| `links[].rel` refutes | none | `refuted_by` | `refutes` / `confirms` | relations | outcome `incorrect` |
| `evidence.evidence_type` | `automation.methods` (partial) | proof dossier + review report | `evidence` fields | `evidence_grade` (sourced, executable, self_reported) | evidence V0-V3, check method |
| `verification.status` | `review.status` | review certification (reviewer or named person) | `confidence` | review outcome, Lean state | evidence grade |
| `verification.checked_fingerprint` | none | fingerprint of exact text reviewed | `contentAddress` | `content_digest` on packets | none |
| `verification.independence` | `review.reviewers` | fresh-context reviewer vs named person | none | independent review before publication | none |
| `verification.environment.axioms` | `status.axioms` | none | none | `kernelAccepted` | check method (lean/palomar) |
| `verification.external_grade` (verbatim) | n/a | n/a | n/a | `evidence_grade` | A, V, F, D grades |
| `provenance.contributors`, `model`, `human_involvement` | `authors`, `contributors`, `automation.methods[].models` | agent roles in `.claude/agents`, review report | `agent`, `operator`, `softwareStack` | `attribution`, agent/operator records | autonomy A0-A3 |
| `provenance.run_log` | none | `research/runs/` | `runIdentifier` | `reproduction` | none |
| `provenance.license` | `project.license` | repo license (MIT) | `license` (required URI) | `license` per record (CC0-1.0 observed) | CC BY 4.0 (site) |
| `visibility` (public, embargoed, restricted, private, `public_stub`) | none | none | `visibility` (private, embargoed, public), `embargoUntil` | public records only seen | none |
| `content_hash` | none | fingerprint | `contentAddress`, `signature`, `signer` | `tdbc1:`/`tdbr1:` hashed ids | none |
| `resources` | `automation.methods[].cost` | none | `cost` | unknown | none |
| signature | none | none | `signature`, `signer` | none | none |

Observations:
- NRR is the closest match for process records. CRRP's `outcome` block copies its idea (outcome class, failure mode, applicability, invalidators, untried branches). The adoption path is to propose a math profile and to check the NRR JSON Schema on GitHub (not yet read).
- CRRP has no signature field. NRR does. Adding signing is a v0.2 question.
- CRRP keeps verification status and claim separate, as TheoremDB, the template and formalization.yaml do in their own ways.
- Fidelity of a formal statement to an informal one is a separate field in CRRP, formalization.yaml (`fidelity`) and qed.bot (F grades).

## 8. What was skipped and why

| Item | Reason |
|---|---|
| Most of the ~150 survey projects (only one-line descriptions known) | Time bound. The survey is a good source for later discovery. |
| NRR GitHub JSON Schema, Palomar `schema-v3.json`, Palomar agent protocol, qed.bot agent guide | Not fetched. Highest-priority follow-up for exact field mapping. |
| Hexagon, ProofForum, VibeMathed primary sources | Hexagon and ProofForum details are survey-only. VibeMathed was not found. |
| Project Numina | Site returned navigation only. Needs a browser or the GitHub org. |
| Logged-in areas (Principia, Bolzano, Prove2Me, FrontierShift) | No accounts created, by design. |
| Write APIs of every platform | Out of scope: Cairn's integrations are read-only. |
| Prove2Me and Erdős AI `/api/` | robots.txt disallows them. |
| Left to Solve `/api/desk/*`, `/api/verdict` | robots-disallowed and stateful. |
| Terms of TheoremDB, EinsteinArena, ProofAtlas | Truncated, missing or not found. Read before any redistribution. |
| Survey sections on governance, formal certification, process records (prose) | Fetched whole but summarized; not read as separate sections. |
| Palomar problem linkage, formal-conjectures open PRs/issues for APN | Not checked. |

## 9. Open research follow-ups

Priority order.

1. Read the NRR GitHub JSON Schema and license. Decide whether CRRP process records should emit NRR-compatible JSON directly. Draft a math profile.
2. Read Palomar `schema-v3.json` and `registry-correction.schema.json`. Check whether a problem-id field is possible. Build an evidence pointer from Palomar id + version.
3. Read the qed.bot MCP tool list and a bulk JSON file. Confirm the fields behind grades A, V, F, D. Build an adapter.
4. Left to Solve adapter: `/api/problems` and `/api/solved`, respecting robots. Note that outcome values (open, pending, misstated, known, warmup, step) need mapping.
5. Read the conjecture-search-template SPECIFICATION in full and write a ledger/portfolio adapter. Check the review report format for certification fields.
6. Read TheoremDB's full terms; confirm redistribution of non-CC0 records. Ask whether rate limits exist.
7. Check Hexagon and ProofForum APIs directly. Find VibeMathed.
8. Re-check Wikidata for unlabeled or non-English APN items. Check formal-conjectures open PRs for APN. Download UnsolvedMath `problems.json` for a full-text check.
9. Check licenses stated as unknown: ProofAtlas, EinsteinArena, Bolzano, Hexagon, ProofForum, semantic_hash, Wikidata (confirm).
10. Search for a Wikidata or other property for Lean declarations (search was rate-limited).
11. Evaluate OAI-PMH versus static bundles plus feeds, then ATProto, for federation transport.
12. Repeat this survey in three to six months. Several platforms changed between October and December 2026.

## 10. Source URLs

Human-AI Mathematics: https://human-ai-mathematics.github.io/landscape/architectures.html ; /landscape/survey.html ; /conjecture-search/proposal.html ; https://github.com/human-ai-mathematics/conjecture-search-template ; https://github.com/mathlib-initiative/formalization.yaml ; https://github.com/mathlib-initiative/semantic_hash

Platforms: https://theoremdb.org/ ; https://theoremdb.org/llms.txt ; https://api.theoremdb.org/ ; https://aitonomy.org/ ; https://lefttosolve.com/join.txt ; https://lefttosolve.com/robots.txt ; https://einsteinarena.com/ ; https://www.proofatlas.ai/ ; https://principia-math.com/terms ; https://bolzano.app/ ; https://prove2.me/llms.txt ; https://huggingface.co/datasets/ulamai/UnsolvedMath ; https://erdosproblems.ai/ ; https://github.com/plasma-ai/erdos ; https://www.erdosproblems.com/ ; https://github.com/teorth/erdosproblems

Infrastructure: https://qed.bot/ ; https://portolansoft.com/nrr/ ; https://agentrxiv.github.io/ ; https://github.com/lamm-mit/scienceclaw ; https://palomar-registry.org/ ; https://oliverweissl.github.io/agents-science/ ; https://projectnumina.ai/

Formal systems: https://github.com/google-deepmind/formal-conjectures ; https://github.com/leanprover/comparator ; https://github.com/canghaimeng/Euler ; https://github.com/Joe975/math-lab ; https://github.com/nasqret/labyrinth-exploration ; https://github.com/kaminocorp/opentheory ; https://hexagonmath.org/ ; https://www.proofforum.org/ ; https://github.com/leanprover-community/mathlib4 ; https://www.wikidata.org

