---
task: T2334
category: Changed
release_note_required: true
---

- T2334 — Guided Create and task workers now scope deterministic sweeps, cleanups, audits, and pattern migrations by area and classification rule instead of incomplete file lists, so workers systematically find and handle every qualifying match in scope.
  - Technical: Added exhaustive area-scoped planning and worker discovery rules in the bundled `task` skill and Guided Create prompt with contract tests.
  - Risk/Migration: none.
