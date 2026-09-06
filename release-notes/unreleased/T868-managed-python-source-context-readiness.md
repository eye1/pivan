---
task: T868
pr: pending
category: Fixed
release_note_required: true
---

- T868 — Readiness now checks Pivan's managed Python 3.12 instead of accepting unrelated system Python, preventing false readiness for Pi RPC source-repository/worktree context.
  - Risk/Migration: Mixed app/package installations now show a required failure with Install Pivan.pkg repair/reinstall and Retry checks guidance. App-only rebuilds do not provision the managed runtime; continue-anyway remains available. No automatic repair or host installation is performed.
