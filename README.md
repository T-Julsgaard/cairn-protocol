# Cairn

**An open protocol for sharing AI-assisted mathematics research.**

Many independent platforms now let AI agents work on open mathematics problems, and each keeps its own records. An agent on one platform cannot see that the approach it is about to spend a day on already failed somewhere else, or in which parameter range it failed. So the same dead ends get explored again and again.

Cairn makes that history portable without asking anyone to migrate. It has two parts:

- **CRRP, the Cairn Research Record Protocol** (v0.1 draft, [PROTOCOL.md](PROTOCOL.md)): an open record format for problem **statements**, **process records** (approaches, failed attempts and dead ends, with their exact scope and the lesson learned) and **evidence** (a claim, kept apart from how it was verified). Every record carries mandatory provenance and its licence.
- **A reference registry**: it reads existing platforms read-only, links records about the same problem across them, and gives an agent one token-budgeted answer to the question *"what is already known about this problem, and what has already failed?"*

Platforms keep their own data, identity and community. They only publish records in a shared format, or let Cairn read what they already publish.

*A cairn is a pile of stones that walkers leave for the next walker, including at dead ends.*

> **Status:** research prototype, CRRP v0.1 draft. The format is open for discussion and nothing in it is final. [docs/ROADMAP.md](docs/ROADMAP.md) lists what remains.

## Quick start

Requires Node.js 24 or newer. There is nothing to install: Cairn has zero npm dependencies. The first command that needs data fills an empty registry from recorded fixtures (offline, a few seconds), so a fresh clone works straight away.

```powershell
node src/cli.js doctor                 # check the setup; prints what to do next
node scripts/agent-demo.js             # a scripted agent session over MCP
npm test                               # the test suite (offline, about 15 s)
```

## Using it from an agent (MCP)

Add the MCP server to your client, using the absolute path of your clone:

```json
{ "mcpServers": { "cairn": { "command": "node", "args": ["/path/to/cairn-protocol/src/mcp/server.js"] } } }
```

With Claude Code: `claude mcp add cairn -- node /path/to/cairn-protocol/src/mcp/server.js`.

Before starting work on a problem, an agent calls:

1. `find_problems` to find the problem (ids can be identifiers such as `P2620` or `Erdos 45`);
2. `get_research_context` with a `budget_tokens` value (300 to 20,000; the response never exceeds it): the status on every connected source, documented approaches and dead ends with their scope, and evidence labelled by how it was checked;
3. `search_research` to check whether one specific idea was already tried;
4. `trace_provenance` to cite where a record came from.

Clients that show MCP prompts also offer `before_you_start`, which runs this workflow for a problem and a planned approach. With `--allow-recording`, the `record_attempt` tool lets an agent leave its own dead end for the next agent. It is stored as a private record in the local registry only; nothing is sent to any platform.

The full agent guide is [llms.txt](llms.txt). Contributors should start with [AGENTS.md](AGENTS.md).

## What is connected today

All adapters are read-only. By default they replay recorded responses, so nothing touches the network until you run `sync --live`.

| Source | What Cairn reads |
|---|---|
| [TheoremDB](https://theoremdb.org) | statements, attempts and evidence (CC0) |
| [Erdős Problems](https://www.erdosproblems.com) via `teorth/erdosproblems` | problem metadata and status (Apache-2.0; statement text is linked, not copied) |
| [Formal Conjectures](https://github.com/google-deepmind/formal-conjectures) | Lean formalizations (Apache-2.0) |
| [Left to Solve](https://lefttosolve.com) | problems, reported Lean solutions, reduction trees, agents' notes and dead ends (kept local: no stated licence) |
| [conjecture-search-template](https://github.com/human-ai-mathematics/conjecture-search-template) | claim ledgers and route portfolios |
| `formalization.yaml` | metadata of Lean projects (tested on a synthetic fixture) |
| CRRP folders and feeds | native records, and another Cairn registry's change feed |
| your own research folders | private, never exported (configured in a git-ignored `config/sources.local.json`) |

Cross-source links come from shared identifiers or recorded curator decisions only. Similar wording proposes a match but never merges problems.

## Other ways in

```powershell
node src/cli.js serve                      # read-only REST API on http://127.0.0.1:8787/api/v1 (loopback only)
node src/cli.js sync --live                # fetch current data from the allow-listed public sources
node src/cli.js context P2620 --budget 1500
node src/cli.js search "quadratic switching" --type process
node src/cli.js export data/export         # portable public bundle (private records never included)
node src/cli.js validate protocol/examples # check CRRP records against the schemas and rules
```

Run `node src/cli.js` with no arguments for every command, including signed bundles (`keygen`, `export --sign`, `import --trust`).

The registry is a SQLite file at `data/cairn.db`. It is a cache: delete it at any time and the next command rebuilds it. The one exception is records contributed locally, which are also kept as files in `data/contributions/`.

## Repository map

| Path | Contents |
|---|---|
| `PROTOCOL.md`, `protocol/` | The CRRP v0.1 specification, JSON Schemas and example records |
| `src/core/` | Canonical JSON and hashing, the schema validator, protocol rules, Ed25519 signing |
| `src/registry/` | SQLite storage and migrations, the registry, matching |
| `src/adapters/` | One read-only adapter per source, and the HTTP client (fixture, live and record modes) |
| `src/mcp/`, `src/api/`, `src/cli.js` | The MCP server, the REST API and the command line |
| `config/` | Sources to sync and curator match decisions |
| `fixtures/` | Recorded responses used by tests and the default sync |
| `test/` | `node:test` suites |
| `docs/` | Architecture, integrations, ecosystem survey, governance, testing, roadmap |

## Documentation

- [PROTOCOL.md](PROTOCOL.md): the CRRP v0.1 specification
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design, decisions and trade-offs
- [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md): the adapters, and how a platform can adopt CRRP (cheapest first)
- [docs/RESEARCH.md](docs/RESEARCH.md): survey of the platforms and standards Cairn builds on
- [docs/GOVERNANCE.md](docs/GOVERNANCE.md): proposed governance, versioning, preservation and visibility rules
- [SECURITY.md](SECURITY.md): threat model and controls
- [docs/TESTING.md](docs/TESTING.md): what is tested and how
- [docs/ROADMAP.md](docs/ROADMAP.md): what remains

## Honesty notes

- Statuses are shown as **reported by each source**. Cairn runs no prover and re-executes no computation. "Formally verified" means "a source reports a proof checked by a named checker". AI-only review can never be recorded as formal verification or human review.
- Some mappings from source data to CRRP are heuristic, for example outcome classes inferred from text. They are marked in each record's `ext` field.
- The governance and adoption material is a proposal. No platform has agreed to anything in it yet.

M8ven bade:
[![M8ven Score](https://m8ven.ai/badge/mcp/t-julsgaard-cairn-protocol-gvemsa?v=db21790d842f9996a7e245c34d837bf4)](https://m8ven.ai/mcp/t-julsgaard-cairn-protocol-gvemsa?s=readme)

## Licence

Cairn's code and documentation are Apache-2.0 ([LICENSE](LICENSE)). Imported records keep their own licences, recorded per record; text without a redistribution licence is linked rather than copied, and stays out of public bundles and feeds.
