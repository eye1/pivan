---
task: T0925
pr: pending
category: Fixed
release_note_required: true
---

- T0925 — Task creation now recovers automatically from proven safe commit-stage Git index-lock contention, sharing staging's existing 10-second recovery budget.
  - Technical: Private Git acquisition evidence prevents unsafe hook replay; input checks and path-scoped commits protect concurrent work. Ambiguous failures retain task files for inspection without claiming publication.
  - Risk/Migration: No locks are removed. Unfamiliar Git traces or changed inputs stop safely. Normal operators receive the fix through a later compatible installer/reinstall; source merge alone does not upgrade installed helpers.
