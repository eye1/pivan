---
task: T1429
pr: pending
category: Fixed
release_note_required: true
---

- T1429 — Cleanup now plans from existing scratch/worktree resources so large task catalogs do not delay independent eligible cleanup behind unrelated lifecycle history. Bounded correlated helper/native diagnostics retain stage progress and timeout or partial-effect facts even when the helper is terminated.
  - Risk/Migration: Destructive cleanup keeps fresh lifecycle, exact ownership/path/registration and cancellation fences; retention ages, hourly cadence and native deadline are unchanged. Source delivery requires a separately authorized compatible app/runtime upgrade; it does not clean live resources or install/restart the app.
