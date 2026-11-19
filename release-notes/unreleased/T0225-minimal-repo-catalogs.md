---
task: T0225
pr: pending
category: Changed
release_note_required: true
---

- T0225 — Epic repository catalogs now have a minimal, verified Markdown schema; `repo-catalog verify` checks files without changing them.
  - Risk/Migration: breaking validation change. `validate-harness` and `create-epic --repo-catalog-file` reject prose catalogs. Follow [Repository Catalog Schema v1](../../docs/repo-catalog-schema.md): retain repo facts/doc links, saved CI JSON and numbered advisory targets; move living rules to `epic.md`/`content/`. No automatic migration. Saved CI data and source-setup compatibility are unchanged.
