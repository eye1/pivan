# JSON Repository Catalog Schema v1

The canonical [repository catalog schema](../src-tauri/harness-skills/.agents/skills/epic/repo-catalog-schema.md)
ships with `epic`. It defines the bounded versioned JSON router, unchanged inner
saved CI setup and numbered advisory target objects. `pivan-harness repo-catalog
verify <path>...` is read-only; `validate-harness` checks existing catalogs and
`create-epic` refuses invalid supplied catalogs before writing. Absent catalogs
remain valid; missing saved CI never means no-CI.

## Manual migration

Before upgrading a workspace with JSON catalogs, remove `evidence` from each
`ciTargets` object. Preserve the remaining target fields and the exact saved-CI
v2 document under `ciExpectations`. The older runtime requires `evidence` and the
new runtime refuses it, so coordinate the catalog change with
[runtime adoption](components-overview.md#runtime-dependencies-and-delivery). To
roll back, restore the compatible catalogs from Git and reinstall the previous runtime.

For a workspace still using `repos.md`, add `repos.json` beside each Markdown
catalog, preserving repository facts, entry links, references, advisory targets
in the current schema, and saved CI. After installing the compatible app/runtime,
reconcile intervening edits, remove the Markdown catalogs and update live references.
An older app requires its corresponding catalog files restored from Git. Migrate
one selected workspace at a time; there is no automatic conversion or fallback.
