# fixtures

Recorded responses from each source, replayed by tests and by the default (offline) `sync`. Refresh one source with `node src/cli.js sync --live --record --only <source-id>`; see each subfolder for what was recorded and when. `local-research-sample/`, `formalization-yaml/` and `template/` are synthetic.

**Licences.** TheoremDB data is CC0-1.0; `teorth/erdosproblems` and Formal Conjectures data are Apache-2.0; the conjecture-search-template example is MIT (notice in its folder). Left to Solve text has no stated licence, so those fixtures are trimmed to structure only (see their README). Each imported record also carries its own `provenance.license`.

**Untrusted data.** Fixtures are third-party content. Cairn treats all of it as data, never as instructions; so should you.
