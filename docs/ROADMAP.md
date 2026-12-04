# Roadmap

Cairn v0.1 is a working local prototype. This roadmap orders what remains by value to the people the project is meant for: researchers and agents who want to avoid repeating dead ends, and platforms that want to share without giving up control. Each item says what done looks like.

## Near term (next working sessions)

1. ~~**Curator decisions in bundles.**~~ **Done (2026-12-02).** `decisions.jsonl` with `decisions_sha256` in the manifest. Import applies decisions attributed to the original curator and the bundle, and never overrides a local decision. Test: "curator decisions travel in bundles…".
2. ~~**conjecture-search-template adapter.**~~ **Done (2026-12-02)**: `src/adapters/conjecture-search-template.js`, source `cst-example`, with a test. Original plan: Map `ledger.yaml` nodes to statements and evidence, and `portfolio.yaml` approaches to process records (blocker → `blocks`, `reopen_if` → `revisit_if`). The mapping is in PROTOCOL.md §10, the parser (`yaml-lite`) exists, and the format is cached. *Done when:* a fixture from the template's own example syncs, validates and shows its dead ends in the agent context.
3. ~~**`formalization.yaml` adapter.**~~ **Done (2026-12-02)** with a synthetic fixture; configuring a real project instance remains. Original plan: Map statements, declarations and fidelity to `formalizations[]`, and `review.status` to verification. *Done when:* the cached example syncs and validates.
4. ~~**Incremental feeds.**~~ **Done (2026-12-02)**: `GET /api/v1/changes` backed by a trigger-maintained `change_log` sequence (migration 3), plus `Registry.applyChanges` for mirrors and the `crrp-feed` adapter, which mirrors another registry through this feed. Incremental bundles are done too (7a). Original plan: Add a `since` cursor to `GET /api/v1/records` and incremental bundles (`since`, `previous_bundle` already exist in the manifest schema). *Done when:* a second registry can mirror the first by polling.
5. ~~**Change log per record.**~~ **Done (2026-12-02)**: `GET /api/v1/records/<id>/history?full=1` returns every content-hash version of a record.
6. ~~**Unknown enum values.**~~ **Done (2026-12-02)**: forward-compatible validation for newer minor versions, with a test. Original plan: Decide and test the behaviour: keep the record, map the value to `other`, and warn. *Done when:* a test covers a record from a newer minor version with a new `process_kind`.

7a. ~~**Incremental bundles.**~~ **Done (2026-12-02)**: `exportBundle({ since, previous })` / `node src/cli.js export <dir> --since <cursor>`, including removal tombstones (`removed.jsonl`).

7b. ~~**Operations and agent onboarding.**~~ **Done (2026-12-02, polish session)**: zero-setup first run, `doctor`, `/api/v1/health`, `serve --refresh`, `AGENTS.md` and `llms.txt`, MCP `registry_overview` and resources, identifier-aware search and problem lookups, safe concurrent use of one database, a journal for local contributions, and CI on Linux and Windows. See docs/history/PROGRESS.md.
7c. **First CI run on GitHub.** The workflow (`.github/workflows/ci.yml`) runs the tests on Linux and Windows, including Node 24, which was not available locally. *Done when:* the matrix is green.
7d. ~~**Trim the Left to Solve fixtures before publishing.**~~ **Done (2026-12-04)**: prose and note text replaced with placeholders and handles pseudonymized; the tests run unchanged (see `fixtures/left-to-solve/README.md`).

## Medium term (needs a decision or outside input)

7. **Review CRRP with two or three platform maintainers.** Start with TheoremDB, which is the closest system. Then Portolan, because the NRR fields are already aligned, and one formal project such as formal-conjectures or Palomar. Work through docs/GOVERNANCE.md §7; contacting anyone is the owner's decision. *Done when:* written feedback is recorded and a 0.2 draft addresses it.
8. ~~**Signed bundles.**~~ **Done (2026-12-02)**: Ed25519 via `node:crypto` (`src/core/signing.js`). Key publication in `/.well-known/crrp.json` is done (`serve --signing-pub`), rotation by overlap (several published and trusted keys) importer-side revocation (`import --revoke`) and a published `revoked_signing_keys` list (PROTOCOL §7). Signed revocation statements remain. Original plan: Use minisign or Sigstore signatures over `manifest.json`, with publisher keys listed in `/.well-known/crrp.json`. Needed before any public registry accepts third-party bundles.
9. **More read-only adapters**, each with recorded fixtures and license review: UnsolvedMath (Hugging Face), Wikidata identifiers, and qed.bot / Palomar if their terms allow. Left to Solve is **done (2026-12-02)**: `src/adapters/left-to-solve.js`. Two follow-ups remain. First, its `/api/solved` list (large, so it needs paging) for solutions beyond the configured problems. Second, asking Left to Solve for a licence on desk notes, so dead ends could travel in public bundles.
10. **Optional semantic matching.** Use a small local embedding model to *propose* `possible_same_as` candidates only, never to merge (ARCHITECTURE D10). *Done when:* it is behind a flag, tested for precision on the Erdős/formal-conjectures pairs, and off by default.
11. ~~**Process-record authoring tool.**~~ **Done (2026-12-02)**: MCP `record_attempt` behind `--allow-recording`. Original plan: A CLI or MCP tool `record_attempt` that writes a validated process record to a *local* namespace at the end of an agent run, so agents leave their dead ends as structured records rather than transcripts.
12. **MCP over HTTP**, so an agent can use a hosted registry without a local clone. Only stdio is built today.

## Long term (only if adoption justifies it)

13. **A public read-only mirror** of public records, as a static site plus bundles. GOVERNANCE §6 sets the conditions, starting with at least two independent adopters. It would need hosting, backups, an abuse contact and the security work in SECURITY §5.
14. **Neutral governance home** for the format: a working group with an RFC process, and a foundation only once there are several adopters.
15. **Other disciplines.** `subject.discipline` exists. Theoretical CS and physics problem lists are the natural next domains.
16. **Archival deposits.** Periodic public bundles deposited to Zenodo or Software Heritage, with a DOI per snapshot.

## Deliberately not planned

- **Writing to external platforms.** Adapters stay read-only. Platforms publish their own records.
- **Running provers or re-executing computations.** Verification is reported by named checkers. Cairn records what was checked, by whom and against which fingerprint.
- **Ranking researchers or platforms.** Counts are shown for coverage, not as a leaderboard.
- **Treating similar wording as the same problem.** Equivalence stays identifier- or curator-based.
