---
task: T686
pr: pending
category: Fixed
release_note_required: true
---
- T686 — Remote CI hygiene for completed Kanban tasks now treats post-merge main/base CI as the durable signal and drops stale feature-branch requests after merge.
  - Technical: base request registration and observation cleanup supersede matching feature requests while preserving main-run history for operator diagnostics.
  - Risk/Migration: existing stale feature requests converge through the remote-CI observer without manual task metadata edits.
