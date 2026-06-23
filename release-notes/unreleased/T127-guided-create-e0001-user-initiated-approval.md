---
task: T127
pr: pending
category: Changed
release_note_required: true
---
- T127 — Guided Create task clarification now distinguishes operator-initiated E0001 harness tasks from auto friction-scan proposals: an operator-initiated E0001 task with a Target layer and preliminary Cost estimate in the plan is created as `🟡 Not started` with no `🔵 Proposed` gate; only friction-scan-surfaced harness findings route to `🔵 Proposed`.
  - Technical: adds an E0001 target-epic distinction bullet to the guided task-creation prompt's ticket-creation behavior, mirrored to focused tests.
  - Risk/Migration: none.
