# CRRP v0.1: Cairn Research Record Protocol (draft)

CRRP is a small JSON format for exchanging research records between independent systems. A platform that can write JSON files can adopt it. The normative definitions are the JSON Schemas in `protocol/schemas/` (draft 2020-12). This document explains them and adds the rules that schemas cannot express.

**At a glance.** There are three record types. A *statement* says what is asked. A *process* record says what someone tried, in exactly which scope, how it ended and what the next person should learn from it. An *evidence* record states a claim and, separately, how it was verified and by whom. Every record carries provenance (who, where, which licence) and a visibility level. The smallest valid records are in [docs/INTEGRATIONS.md §5](docs/INTEGRATIONS.md#5-how-a-platform-adopts-crrp-cheapest-first); complete examples are in `protocol/examples/`. Check your own records with `node src/cli.js validate <file or folder>`.

Key words MUST, SHOULD and MAY are used as in RFC 2119.

## 1. Records

Every record is a JSON object with a shared **envelope**:

| Field | Req. | Meaning |
|---|---|---|
| `crrp` | yes | Protocol version as `major.minor`, e.g. `"0.1"` |
| `type` | yes | `statement`, `process` or `evidence` |
| `id` | yes | `crrp:<origin>:<local>`. `<origin>` is a namespace the publisher controls: a domain name, or `local.<name>` for unpublished work. `<local>` MUST stay stable across versions. |
| `title` | yes | Human-readable title |
| `provenance` | yes | See §4 |
| `visibility` | yes | See §5 |
| `version` | no | Origin-side version number |
| `links` | no | Typed relations: `{rel, target (crrp id) or url, note, confidence}`. rel ∈ about, depends_on, builds_on, supersedes, refutes, supports, reproduces, derived_from, same_as, possibly_same_as, generalizes, specializes, related, cites, continues, overlaps_with, blocks, answers, bounded_by, assumes |
| `tags` | no | Lowercase tags |
| `content_hash` | no | `sha256:<hex>`, see §6 |
| `ext` | no | Extensions keyed `<namespace>:<name>`. Consumers MUST ignore extensions they do not understand. |

Unknown top-level fields are invalid; this catches typos. Fields starting with `x-` are tolerated for experiments.

### 1.1 Statement

A statement says *what is asked*. It never asserts that anything is proved.

- `statement_kind`: one of open_problem, conjecture, question, theorem, lemma, definition, construction_task, optimization_problem, benchmark_problem or other.
- `statement`: `{text, format}`. The format is `text`, `markdown`, `markdown+tex` (TeX between `$…$` / `$$…$$`; `\(…\)` and `\[…\]` are also accepted), `latex` or `lean4`.
- `summary` (at most 600 characters).
- `alternative_formulations[]`: `{statement, relation, justification}`. The relation is equivalent, equivalent_claimed, stronger, weaker, special_case, generalization, reformulation or formalization.
- `identifiers[]`: `{scheme, value, url}`. Registered schemes: `wikidata`, `erdosproblems`, `formal-conjectures`, `lean`, `palomar`, `oeis`, `theoremdb`, `qed.bot`, `unsolvedmath`, `opg`, `msc2020`, `arxiv`, `doi`, `swhid`, `url`. Private schemes start with `x-`.
- `formalizations[]`: `{system, declaration, module, repository{url, commit, path}, statement_hash, library_versions, fidelity}`. Having a formalization says nothing about proof.
- `subject`: `{msc2020[], keywords[], discipline}`.
- `assumptions[]`; `references[]`.
- `status`, plus an append-only `status_history[]`. Each entry is `{value, as_of, reported_by, evidence[], note}`; the value is open, proved, disproved, solved, partially_solved, falsified_variant, independent, ill_posed or unknown. A status is always **a report by a named source at a time**.

### 1.2 Process

A process record is one unit of investigation. It is designed so that a later agent can decide in seconds whether to repeat, extend or skip the work.

- `process_kind`: approach, attempt, hypothesis, experiment, finding, obstacle, refutation, search_space_reduction, open_question, next_step, reassessment, literature_review or other.
- `about[]` (required): the statement ids it addresses.
- `summary` (required, at most 600 characters): what was done.
- `lesson` (at most 600 characters): the single most useful thing a successor should know.
- `method`: `{description, techniques[]}`. Technique tags are used for overlap detection.
- `scope`: `{coverage, restrictions[], assumptions[], parameters, exhaustive}`. **A negative result is evidence only within its scope.**
- `outcome` (required):
  - `status`: planned, active, succeeded, partial, failed, abandoned, superseded, inconclusive, blocked or refuted;
  - `reason`: REQUIRED for failed, abandoned, blocked and refuted;
  - `failure_mode`: obstruction_proved, counterexample_found, search_exhausted, resource_limit, error_found, subsumed_by_prior_work, not_novel, unpromising, out_of_scope, tooling_limit or unknown;
  - `applicability`, `invalidators[]` (findings that would reopen it), `untried_branches[]`, `revisit_if`, `decided_at`.
- `findings[]`, `obstacles[]`, `search_space{before, after, basis}`, `open_questions[]`, `next_steps[]`.
- `code[]` (repository, commit, path, swhid), `resources` (cpu/gpu/wall hours, tokens), `started_at`, `ended_at`.
- `documents[]`: full write-ups, logs or transcripts for detail on demand.

The negative-result fields line up with the Portolan Negative-Results Record (outcome class, failure mode, applicability conditions, invalidators, untried branches). Blockers and `revisit_if` correspond to the `blocker`/`reopen_if` fields of the conjecture-search-template portfolio.

### 1.3 Evidence

- `claim` (required): `{text, about[], polarity (supports/refutes/partial/neutral), resolves_statement, scope}`.
- `evidence_type`: informal_argument, written_proof, computation, exhaustive_search, reproduction, counterexample, certificate, formal_proof, literature, human_review, ai_review or other.
- `verification` (required): records how the claim was checked, separately from the claim itself.
  - `status`: unverified, self_reported, ai_reviewed, human_reviewed, independently_reproduced, formally_verified, peer_reviewed_publication, disputed or retracted;
  - `verifiers[]`, `method`;
  - `environment`: `{system, version, libraries[], axioms[], hardware}`;
  - `checked_at`;
  - `checked_fingerprint`: the hash of exactly what was examined. Certification is bound to a version;
  - `independence`: `{level: author/same_session/same_team/fresh_context/independent_party/unknown, saw[]}`;
  - `reported_by`;
  - `external_grade[]`: grades on other scales, kept verbatim, e.g. TheoremDB evidence grade, qed.bot V-grade, Palomar id.
- `artifacts[]`, `code[]`, `limitations[]`, `reproduction{instructions, expected_output_sha256, cost}`.

## 2. Rules beyond the schemas

A conforming validator MUST check the following. `src/core/protocol.js` is the reference implementation.

1. `formally_verified` requires `evidence_type` to be `formal_proof` or `certificate`, and requires `verification.environment.system`.
2. A formal proof whose axioms include `sorryAx` is not formally verified.
3. `evidence_type: ai_review` can only have status unverified, self_reported, ai_reviewed, disputed or retracted.
4. `human_reviewed` or `peer_reviewed_publication` with only AI-agent verifiers is invalid.
5. `independently_reproduced` with independence level `author` is invalid.
6. If `content_hash` is present, it MUST match the record.
7. A record MUST NOT link to itself.
8. Warnings:
   - expired embargo;
   - `NOASSERTION` license;
   - a negative process outcome without scope;
   - a claim that resolves the statement with weak verification;
   - a record targeting a newer minor version.

## 3. Assurance (registry-side, informative)

Registries SHOULD compute their own assurance level from reported verification instead of copying labels:

0 disputed or retracted · 1 claimed (unverified or self-reported) · 2 AI-reviewed · 3 human-reviewed · 4 independently reproduced or peer-reviewed publication · 5 formally verified by a named checker (as reported).

## 4. Provenance

`provenance` is mandatory on every record:

- `origin`: `{platform, platform_url, record_url, native_id, native_version, retrieval{method, adapter, adapter_version}}`;
- `retrieved_at`;
- `contributors[]`: `{name, kind (human/ai_agent/organization/software/unknown), role, model{provider, name, version}, identifiers[]}`;
- `human_involvement`: none, prompted, supervised, co_authored, human_authored or unknown;
- `created_at`, `updated_at`;
- `license`: `{spdx, url, redistribution (full/metadata_only/link_only/none/unknown), note}`;
- `repository{url, commit, path, swhid}`, `run_log`, `derived_from[]`, `attribution`.

## 5. Visibility

`visibility.level`:

- `public`;
- `embargoed`: requires `embargo_until`, and becomes public after it;
- `restricted`: limited to an `audience[]`;
- `private`.

With `public_stub: true`, a registry MAY publish that a non-public record exists (kind, outcome, the statement it concerns, origin) without its content. Registries MUST NOT expose non-public records outside their audience and MUST NOT include them in public bundles.

## 6. Content hash

`content_hash = "sha256:" + hex(sha256(JCS(record′)))`, where JCS is RFC 8785 canonical JSON and record′ is the record without `content_hash`, without any registry-local `_registry` block, and without `provenance.retrieved_at`. Re-fetching an unchanged record therefore leaves its hash unchanged.

## 7. Bundles

A bundle is a directory, or an archive of one, containing:

- `records.jsonl`: one canonical-JSON record per line, sorted by id;
- `manifest.json`: validated by `bundle.schema.json`, with `crrp`, `bundle_id`, `created_at`, `publisher`, `record_count`, `counts_by_type`, `records_sha256` (sha256 of the exact bytes of records.jsonl), `visibility_ceiling` (the most sensitive level present), `origins`, `license_summary` and optionally `since` / `previous_bundle` for incremental bundles;
- `decisions.jsonl` (optional): curator decisions about whether two statements are the same problem. Each line is `{a, b, decision: confirmed|rejected, decided_by, method, reasons, decided_at}`, covering only pairs whose two records are both in the bundle. It is referenced by `decision_count` and `decisions_sha256`.

An **incremental bundle** sets `since` to the cursor it starts after, and `previous_bundle` to the bundle it continues. It contains only records changed since then. The reference registry also writes `x-cairn-cursor` (its change-feed position at export) to use as the next `since`. Removals since the previous bundle travel as tombstones in `removed.jsonl` (`{id, removed_at}` per line, referenced by `removed_count` and `removed_sha256`). Importers mark those records removed and never delete them. Nothing else in an incremental import removes records.

A bundle MAY be signed: `manifest.sig.json` holds an Ed25519 signature over the exact bytes of `manifest.json` (which carries every file's sha256), the signer's public key and its key id (`ed25519:` + the first 32 hex digits of the SPKI sha256). Trust comes only from public keys the importer already holds, never from the key inside the bundle. An importer MUST reject a bundle whose signature does not verify, and MAY require a trusted signature.

**Key rotation.** A publisher rotates by overlap: (1) publish the new key next to the old one in `bundle_signing_keys`; (2) sign new bundles with the new key; (3) after a stated overlap period, remove the old key. Importers trust a *set* of keys, so both verify during the overlap. A bundle already imported stays valid when its key retires, because the signature was checked on import. The reference tools take comma-separated key lists (`import --trust old.pub,new.pub`, `serve --signing-pub old.pub,new.pub`). **Revocation.** An importer keeps a list of revoked key ids and MUST reject any bundle signed by one, even if the key is also in its trusted set (`import --revoke <key_id>`). After revoking, re-check bundles imported under that key: their records keep `_registry.source_id`, so they can be found and removed. A publisher lists revoked key ids in `revoked_signing_keys` in `/.well-known/crrp.json` and drops them from `bundle_signing_keys` (`serve --revoked-key <key_id>`). A mirror SHOULD read that list on each sync and add it to its own revoked set. There is no signed revocation statement in v0.1, so the list is only as trustworthy as the channel it was fetched over.

Importers MUST verify `records_sha256`, and `decisions_sha256` when present. Imported decisions SHOULD NOT override decisions the importing registry made itself. A public bundle contains only public records whose license allows full redistribution.

## 8. Transport (informative)

CRRP does not mandate a transport. The following are known to work:

- a git repository of JSON files (the native adapter reads `*.json` / `*.jsonl`);
- bundles on any static host or archive (Zenodo, Software Heritage);
- the reference REST API (`/api/v1`, see `apiIndex()` in `src/api/server.js`);
- a change feed, `GET /api/v1/changes?cursor=&limit=`. It returns the latest state of each record changed after an opaque cursor, oldest first, as `{op: upsert|remove, id, changed_at, content_hash, record}`, plus `next_cursor` and `complete`. A mirror polls it and passes `next_cursor` back. Removals are tombstones, never deletions. Like a public bundle, the public feed carries only records whose `provenance.license.redistribution` is `full`;
- the MCP tools (`src/mcp/server.js`).

The discovery document is `/.well-known/crrp.json`. It lists the API, schemas, MCP command, the change feed and `bundle_signing_keys` (`{alg, key_id, public_key}`); the reference server publishes them with `serve --signing-pub <file>`. A mirror should pin a key on first use and treat a later change as an event for a human to review.

## 9. Versioning

`crrp` is `major.minor`. During 0.x, minor versions MAY add optional fields and MAY, with notice in the changelog, tighten rules. Consumers MUST reject unknown major versions and SHOULD accept newer minor versions with a warning, ignoring fields they do not know. For a record that targets a newer minor version, the reference validator reports unknown enum values and unknown fields as warnings and keeps the record unchanged (lossless). Consumers treat an unknown enum value as `other` / unknown, for example assurance level 0 for an unknown verification status. Structural errors (missing required fields, wrong types, broken ids) still fail. Records that target the consumer's own version stay strict. See docs/GOVERNANCE.md for the change process.

## 10. Mapping from other formats (summary)

| Other format | CRRP |
|---|---|
| TheoremDB statement / attempt / claim / artifact | statement / process(attempt) / evidence(literature or informal) / evidence(computation), with `external_grade` = TheoremDB evidence grade |
| formal-conjectures `@[category research open]` and `@[formal_proof]` | statement status open and `formalizations[]`; evidence(formal_proof) reported by formal-conjectures |
| teorth/erdosproblems `status`, `informal_status`, `formal_status` | `status` and `status_history[]` with `reported_by` |
| conjecture-search-template ledger node (`status`, `depends_on`, `bounded_by`, `refuted_by`) | statement status; links depends_on / bounded_by; refuting evidence |
| conjecture-search-template portfolio approach (`state`, `blocker`, `reopen_if`, `next`) | process(approach): outcome.status, links blocks, `revisit_if`, `next_steps[]` |
| formalization.yaml `review.status` | verification.status (unchecked→unverified, agent-reviewed→ai_reviewed, peer-reviewed→human_reviewed …) |
| Portolan NRR `outcomeClass`, `failureMode`, `applicabilityConditions`, `invalidators`, `untriedBranches` | process outcome.status, failure_mode, applicability, invalidators, untried_branches |
| Local research-records v1 (approach, experiment, claim, loose_end, task) | process(approach/reassessment), process(experiment, with `duplication_guard` → lesson), evidence, process(open_question), process(next_step) |
