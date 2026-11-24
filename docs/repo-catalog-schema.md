# JSON Repository Catalog Schema v1

The canonical [repository catalog schema](../src-tauri/harness-skills/.agents/skills/epic/repo-catalog-schema.md)
ships with `epic`. It defines the bounded versioned JSON router, unchanged inner
saved CI setup and numbered advisory target objects. `pivan-harness repo-catalog
verify <path>...` is read-only; `validate-harness` checks existing catalogs and
`create-epic` refuses invalid supplied catalogs before writing. Absent catalogs
remain valid; missing saved CI never means no-CI.

## Manual migration

This is a breaking JSON-only format. Add `repos.json` beside each existing
`repos.md`, preserving repository facts, entry links, references, advisory target
fields and the exact saved-CI v2 document under `ciExpectations`. Install the
compatible app/runtime, reconcile intervening edits, then delete the Markdown
catalogs and update live references. No automatic conversion or fallback exists.
Only the selected workspace is migrated; apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery).
Before removal, rollback removes the added JSON files. After removal, an older app
requires its corresponding catalog files restored from Git history as well.
