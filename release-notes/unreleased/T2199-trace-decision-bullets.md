---
task: T2199
category: Changed
release_note_required: true
---

- T2199 — Task traces mark binding execution decisions with `Decision:` bullets, and resuming sessions read them all, so earlier operator instructions are not lost in long traces.
  - Technical: guidance-only change to the `task-state`, `task-execution` and `documentation` bundled skills; no new file, command option or Trace-view change.
  - Risk/Migration: none; existing traces are not backfilled.
