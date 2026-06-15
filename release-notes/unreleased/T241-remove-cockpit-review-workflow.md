---
task: T241
pr: pending
category: Removed
release_note_required: true
---
- T241 — Removed the cockpit Review workflow so the cockpit focuses on General, Checklist, Trace, Plan, and read-only Diff inspection.
  - Technical: Deletes the Review tab/panel, inline comment composer, submit-review formatter/thunk, review session state, review CSS, and review-only tests while keeping Diff timeline/edit-window/follow-latest behavior.
  - Risk/Migration: none.
