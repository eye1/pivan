---
task: T514
pr: pending
category: Fixed
release_note_required: true
---
- T514 — Fixed memory diagnostics so direct defunct child processes are counted even when macOS reports them only as `<defunct>`.
  - Technical: the process-tree parser now classifies direct zombie children before live Pi-child command matching.
  - Risk/Migration: none.
