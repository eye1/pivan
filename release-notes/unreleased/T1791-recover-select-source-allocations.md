---
task: T1791
pr: pending
category: Fixed
release_note_required: true
---

- T1791 — Recover disposed task source worktrees through managed setup without manually removing dangling aliases, including exact surviving origin-only feature history. Explicit `--branch` selection also supports independent same-repository allocations while preserving the established default and each branch's PR history.
  - Risk/Migration: Requires a matching app/runtime update. Unknown ownership, ambiguous or missing feature evidence and surviving absent-directory registrations still refuse safely; no live recovery, cleanup or installed update is performed automatically.
