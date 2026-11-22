# JSON Repository Catalog Schema v1

An optional `epics/E000N-<slug>/repos.json` is an inert repository router, not an
execution runbook. `pivan-harness repo-catalog verify <path>...` checks it read-only;
`validate-harness` checks every existing catalog and `create-epic` verifies supplied
catalogs before writing. Absent catalogs are valid. No automatic conversion occurs.

## Structure

The root requires `schemaVersion: 1` and `repositories` (an array, possibly empty).
Optional keys are `references`, `ciExpectations` and `ciTargets`. Unknown keys,
duplicate JSON keys, duplicate repository names, wrong types and versions refuse.

Each repository requires string fields:

- `name`: logical name, letters/digits/dots/underscores/hyphens, starting alphanumeric,
  without `..`. The selected `pivan-workspace` is implicit and must not be declared.
- `path`: exact absolute primary path or `${PIVAN_REPOSITORIES_ROOT}/<name>`.
  This is inert guidance; no shell evaluation is added.
- `remote`: owner/name or URL, optionally qualified public/private.
- `base`: branch name, without whitespace or Markdown code delimiters.
- `protected`: branch names, `none` or `unknown`, preserved as inert text.
- Optional `docs`: array of Markdown entry-document links.

Workspace-only epics use an empty repositories array. Read-only reference repositories
belong in the optional `references` array of Markdown links, not delivery repositories.
Never infer protection settings. Living rules belong in epic.md/content; commands
belong in repository entry docs, not generic catalog notes or command fields.

`ciExpectations` is the unchanged saved-CI document with its own schemaVersion 2
and repositories array. Its validator owns the exact five-field record contract
(repository/base/hostedCi/checks/origin), trusted producers, explicit no-CI and v1
refusal. Preserve reviewed values; refresh only on operator request. CI=yes needs
fresh trusted exact-head results; CI=no is not a local-validation pass. Missing setup
never implies no-CI. Clean committed selected-primary/main admission and final reread
remain required; feature or dirty catalogs are not merge authority.

`ciTargets` is an optional array of objects with exactly these fields:
`number` (integer, consecutive from 1), `repositoryBase`, `profile`, `target`,
`measure`, `setBy`, `setOn` (real YYYY-MM-DD date), `evidence` (nonempty Markdown-link
array). Other fields are strings. Preserve advisory text and links without
interpretation. Measure briefly names boundary, percentile/per-run cost and window;
evidence owns detailed observations, exclusions and status. Targets never become
required checks, merge/wait gates or permission to skip quality. Ask for missing
targets during CI design/Optimize CI, not ordinary execution; never invent or borrow.

## Bounds and diagnostics

Catalogs are at most 128 KiB UTF-8; arrays contain at most 100 entries. Router strings
are nonempty, single-line, at most 8192 raw characters and 200 visible characters,
excluding link destinations and inline-code/emphasis delimiters. JSON escaping
replaces table pipe escaping. Inner saved-CI validation retains its existing bounds.

Success exits 0 silently; invalid input exits 1 with a bounded `path:1: reason`
diagnostic without raw content. Usage errors exit 2. The command never writes.

## Example

```json
{
  "schemaVersion": 1,
  "repositories": [
    {
      "name": "project",
      "path": "${PIVAN_REPOSITORIES_ROOT}/project",
      "remote": "example/project",
      "base": "main",
      "protected": "main",
      "docs": ["[source guide](https://example.test/project/README.md)"]
    }
  ],
  "ciExpectations": {
    "schemaVersion": 2,
    "repositories": [
      {"repository": "example/project", "base": "main", "hostedCi": false,
       "checks": [], "origin": "operator-declared"}
    ]
  }
}
```
