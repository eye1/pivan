---
task: T802
pr: pending
category: Fixed
release_note_required: true
---
- T802 — Scoped `pivan-harness validate-harness --scope` runs no longer fail because of unrelated out-of-scope task locks, while unscoped validation keeps strict workspace-wide lock hygiene.
  - Technical: passes scope context into kanban validation and labels ignored out-of-scope locks as non-blocking warnings.
  - Risk/Migration: none.
