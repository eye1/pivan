---
task: T161
pr: pending
category: Added
release_note_required: true
---
- T161 — Added `pivan-harness create-epic`, a canonical helper that creates remote-visible Pivan epics with schema-compatible `INDEX.md` files, README rows, optional repo catalogs, JSON output, rollback, and bounded remote-race recovery.
  - Technical: Uses UTF-8 body files for rich Markdown input and validates narrow staging before publishing to `origin/main`.
  - Risk/Migration: Workspace `rh-epic` callers should require a compatible installed harness before depending on the command, with the documented manual fallback for older installations.
