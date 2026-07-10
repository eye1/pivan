---
task: T145
pr: pending
category: Fixed
release_note_required: true
---
- T145 — Normalized Kanban done transitions to retain `Done evidence pending` until deterministic finalization marks `Complete`.
  - Technical: prevents stale close substates from requiring manual state repair while preserving terminal-verifier gates.
  - Risk/Migration: existing task state remains compatible; finalization still owns the terminal `Complete` update.
