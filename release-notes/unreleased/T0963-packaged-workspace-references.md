---
task: T0963
pr: pending
category: Added
release_note_required: true
---

- T0963 — Read Pivan checklist, Kanban and workspace-hygiene references offline with `pivan-harness docs list`, `show` and `path`, without workspace-local copies.
  - Technical: References ship with the installed harness; new workspace scaffolds no longer seed or require them. Schema data semantics are unchanged.
  - Risk/Migration: Existing docs are never automatically deleted. Hold any separately reviewed workspace cleanup until an authorized upgrade proves the installed docs commands and updated scaffold baseline; preserve customized and unrelated docs.
