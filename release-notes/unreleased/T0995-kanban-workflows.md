---
task: T0995
pr: pending
category: Fixed
release_note_required: true
---

- T0995 — Resuming a Kanban task now preserves its saved QA, review and deployment approval gates instead of clearing them.
  - Technical: Kanban Start/Resume coordination, board presentation and reconciliation now have explicit frontend feature owners and connected failure coverage; native admission remains authoritative.
  - Risk/Migration: No schema migration. Existing task files and session history remain compatible.
