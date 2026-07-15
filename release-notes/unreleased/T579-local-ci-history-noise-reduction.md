---
task: T579
pr: pending
category: Fixed
release_note_required: true
---
- T579 — Reduced noisy local harness Check failures by ignoring task-local scratch `kanban.json` artifacts, classifying recoverable retained local CI history patterns, and showing recoverable local-check diagnostics as warnings instead of repair-worthy failures.
  - Technical: preserves strict canonical task-state validation for terminal/finalization paths while applying the demotion only to local-check noise handling.
  - Risk/Migration: none.
