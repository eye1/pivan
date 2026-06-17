---
task: T289
pr: pending
category: Changed
release_note_required: true
---
- T289 — Polished the first-run setup wizard so its workspace, prerequisite, and Pi readiness panels match RepoHub GUI's compact dark app styling more closely.
  - Technical: reuses existing app surface, border, accent, and status tokens in the wizard CSS without changing setup semantics or smoke selectors.
  - Risk/Migration: none.
