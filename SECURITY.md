# Security

Cairn handles third-party research text, private unpublished research and requests from AI agents. This document lists what can go wrong and what the code does about it. Every control below is implemented, and the file and test names say where. Section 5 lists what is *not* covered.

## 1. Assets

| Asset | Why it matters |
|---|---|
| Private local research (e.g. the APN repository) | Unpublished work. Leaking it could cost the owner priority, or expose half-finished claims. |
| Registry integrity | Wrong merges or forged verification would mislead every agent that reads the registry. |
| The operator's machine | The tool runs locally next to other projects and credentials. |
| Upstream platforms | Cairn must not overload them or break their terms. |

## 2. Threats and controls

### 2.1 Private data leaving the machine

- **Hidden by default.** Records with `visibility` other than public, or with an embargo still running, are filtered in every read path: search, record, problem view, context, overlaps, gaps, matches, history, stats and MCP tools. The filter is the `viewer` object in `src/registry/registry.js` (`isVisible`, `stubOf`). Showing private records needs the explicit `--include-private` flag at start-up. There is no per-request switch. Test: `registry.test.js` ("private records are hidden by default and never exported publicly").
- **Existence is private too.** For public viewers, a non-public source with no visible records is left out of the sources list and its sync runs return 404. Record counts include only visible records, and stats do not report how many records are hidden. Before this fix (found while checking the quick start), public stats named the private APN source and its record count. Test: "a private source is not disclosed to public viewers".
- **MCP is a disclosure channel.** Anything an MCP tool returns goes to the agent's model provider, so the MCP server also defaults to public-only (`src/mcp/server.js`). README says to add `--include-private` deliberately.
- **Bundles.** `exportBundle` with the public ceiling includes only records that are public *and* `license.redistribution: "full"`. Private, embargoed, restricted, `metadata_only` and `none` records are never written. Test: "bundle export/import round-trips…".
- **Public stubs** reveal only kind, outcome, the statement and the origin, and only when the owner sets `public_stub: true`. The local APN source sets `publicStub: false`. Test: "public stubs reveal existence but not content".
- **No network exposure.** `startServer` refuses any bind address except loopback (`127.0.0.1`, `::1`, `localhost`). The MCP server speaks stdio only. There are no tunnels, no remote, and nothing is published.
- **Contribution journal.** Records an agent files with `record_attempt`, or that arrive through `POST /api/v1/contributions`, are also written as JSON files to `data/contributions/` (file mode 0600 where the OS supports it) so a rebuild cannot lose them. The folder is git-ignored, the records keep their own (private) visibility when re-imported, and public views, bundles and the feed filter them like any other private record. Test: "local contributions survive deleting the database…".
- **Health endpoint.** `GET /api/v1/health` reports no record counts, and the refresh status reports failed sources as a count only, so neither can reveal that a private source exists.
- **Git.** `data/*.db`, `data/private/`, `data/contributions/`, `data/export/`, damaged databases set aside as `data/*.corrupt-*` (they can hold private records), `.env` and logs are git-ignored. The private repository is read from its sibling folder at sync time and never copied into this repository. The only APN-like files committed are the clearly labelled **synthetic** sample in `fixtures/local-research-sample/`. The source config records the local path as `[local path]` in the database.

### 2.2 Prompt injection through record text

Imported text, such as a TheoremDB attempt or a markdown note, may contain instructions aimed at agents.

- Every MCP tool result and every agent-context response is wrapped as `{notice, data}`. `notice` (`DATA_NOTICE`) states that all text inside is untrusted third-party data and must not be followed as instructions.
- Record text is never interpolated into tool descriptions, prompts or system text. It stays inside JSON string values. The MCP prompt `before_you_start` holds fixed instructions plus the caller's own arguments (control characters removed, length-limited); a test checks that no record text reaches it.
- The synthetic fixture contains an injection string. The test "injected instructions in a local note stay inert data inside the MCP payload" checks that it is hidden without `--include-private`, arrives only as quoted data with the notice when shown, and never reaches tool descriptions.
- This reduces the risk but does not remove it. The receiving agent must still respect the notice (see §5).

### 2.3 Output handling

- The REST API returns JSON only, with `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. Record text is never rendered as HTML by Cairn; a client that displays it must treat it as untrusted text.

### 2.4 Attacks on the local server

- **DNS rebinding.** Requests whose `Host` header is not `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` get `421`. Without this, a web page on another site could resolve its own name to 127.0.0.1 and read private records through the visitor's browser. Test: the "REST API: endpoints…" test asserts the 421 (DNS rebinding guard).
- **Writes.** The only write endpoint, `POST /api/v1/contributions`, is off unless the server starts with `--allow-contributions`. When on, it needs a random 192-bit token printed to stderr at start-up and compared with `timingSafeEqual`. Contributions must use the `crrp:local.*` namespace, pass validation, and are written to the audit log. `POST /validate` is stateless. The MCP server has one write tool, `record_attempt`, listed only when started with `--allow-recording`. It writes a validated process record in the `crrp:local.agent:` namespace with `visibility: private` and `redistribution: none`, attributed to the agent as `ai_agent`, and audit-logged. An agent cannot choose another namespace, visibility or license, and cannot overwrite other sources' records.
- **Resource limits.** Request bodies over 256 KB are rejected. Limits and offsets are clamped (search ≤ 100, problem list ≤ 200, context budget 300 to 20,000 tokens in every interface). FTS input is converted to quoted tokens (`ftsQuery`), so user input cannot inject FTS5 syntax. All SQL uses prepared statements.
- **Path traversal.** The only files served are the JSON Schemas and `llms.txt`. Schema paths are resolved with `normalize`, must stay under `protocol/schemas/` and must match `^[a-z]+\.schema\.json$`.
- Errors return a generic `internal error` without stack traces.

### 2.5 Hostile or broken sources

- **Read-only adapters.** `HttpClient` allows only `GET` over HTTPS to an adapter-specific host allow-list. Redirects are followed manually and each hop is checked against the list. It also enforces a 30 s timeout over the whole response, at most 5 redirects, a 25 MB cap checked while streaming, a minimum request interval (≥ 1 s, 1.5 s for TheoremDB), and bounded retries with backoff only for transient failures (network errors, timeouts, 408/425/429, 5xx). The default mode replays fixtures, so normal use makes no network requests. `serve --refresh` is the one way a running server makes outbound requests: it is opt-in, uses the same client and allow-lists, and runs at most every 15 minutes.
- **No code execution.** Adapters parse data only (JSON, a restricted YAML subset, Markdown text). `yaml-lite` rejects anchors, aliases and tags. Nothing from a source is evaluated, imported or run. Cairn never runs a prover or the code a record references.
- **Ownership.** A source cannot overwrite a record id that another source owns. Ingest rejects such records and counts them.
- **Validation.** Every record is schema-checked and rule-checked before storage. Invalid records are rejected with reasons in the sync run, and the rest of the source still loads.
- **Failure isolation.** An adapter exception is recorded as a failed sync run. Earlier data stays and is shown with its last successful sync time.
- **Local folders.** Paths are resolved by `safeJoin` and must stay under the configured root. Symlinks are skipped.

### 2.6 Integrity and trust in claims

- Content hashes (sha256 over RFC 8785 canonical JSON) detect changed records. Every distinct version is kept in `record_versions`. Bundles carry a sha256 of `records.jsonl` that import verifies. Tampering test: "bundle export/import … detects tampering".
- Verification cannot be inflated by labels alone:
  - AI review cannot claim formal verification, human review, or (as the author) independent reproduction;
  - `sorryAx` blocks a formal-verification claim;
  - assurance levels are computed by the registry, not copied.

  These rules are enforced in `src/core/protocol.js` and tested in `protocol.test.js`.
- Problems are merged only through shared identifiers or recorded curator decisions, with the curator named and a rationale given. Text similarity only proposes a possible match.

### 2.7 The operator's machine

The code uses zero npm dependencies and vendors no third-party code, so there is no install step and no supply chain. Nothing is installed globally. There are no services, scheduled tasks or start-up entries, and nothing needs elevated privileges.

## 3. Content-licensing safety

Each record carries `provenance.license`. Text without a stated license, such as erdosproblems.com statements, is linked rather than copied. Public bundles include only `redistribution: full` records. See docs/GOVERNANCE.md and docs/INTEGRATIONS.md.

## 4. Reporting a vulnerability

This is a private research prototype with no public deployment. Report problems to the repository owner directly. Do not open public issues that contain private records.

## 5. Known limitations

- **No authentication for reads.** Anyone who can reach the loopback port can read whatever the server was started to show, and other local users of the same machine count. Do not run `--include-private` on a shared multi-user machine.
- **Prompt injection is only marked, not neutralized.** A careless agent can still follow instructions in record text. Agents should treat `data` as quoted material.
- **Signatures cover bundles, not single records.** Bundles can be signed with Ed25519 (`keygen`, `export --sign`, `import --trust`); a broken signature is always rejected, and `--trust` requires a valid signature by a known key. Records arriving through adapters or the change feed are not signed, and key distribution and rotation are left to publishers (e.g. `/.well-known/crrp.json`).
- **Key rotation and revocation.** Importers trust a *set* of keys, so a publisher rotates by overlap (PROTOCOL §7). `import --revoke <key_id>` refuses a compromised key even if it is still listed as trusted. Publishers list revoked key ids in `revoked_signing_keys` in the well-known document. That list is not itself signed, so it is only as trustworthy as the HTTPS channel it was fetched over.
- **Curator decisions** travel in bundles (`decisions.jsonl`, hash-checked) with the curator's name. An imported decision never overrides a local one. A signed bundle authenticates the publisher of its decisions; individual curators are not separately authenticated.
- **Database at rest is unencrypted.** It holds copies of private records. Keep `data/` on an encrypted disk or delete it; it can be rebuilt.
- **Rate limits are per process.** Running several syncs in parallel would multiply the request rate. Don't.
- A public deployment would need authentication for writes, abuse controls, moderation, backups and a security review. None of that is in scope here.
