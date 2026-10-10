---
task: T1301
pr: pending
category: Changed
release_note_required: true
---

- T1301 — Scheduler now clearly separates workspace-state validation from task worktree and scratch cleanup, including that successful cleanup may remove nothing.
  - Technical: Labels and descriptions only; job IDs, cadence, read-only behavior and cleanup safety rules are unchanged.
  - Risk/Migration: none.
