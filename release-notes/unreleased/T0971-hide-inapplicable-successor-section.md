---
task: T0971
pr: pending
category: Fixed
release_note_required: true
---

- T0971 — Kanban and Cockpit details hide Automatic successor when the task is Done or no successor is ready now. Existing authorization and handoff history remain inspectable, including revoked and uncertain outcomes.
  - Technical: Display-only readiness reuses canonical verification; read failures remain visible and never grant or revoke authority.
  - Risk/Migration: Requires a compatible app and packaged harness for readiness inspection; older runtime capability errors are shown rather than treated as no candidates. No consent or ledger migration.
