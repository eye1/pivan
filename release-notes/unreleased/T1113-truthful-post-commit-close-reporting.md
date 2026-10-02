---
task: T1113
pr: pending
category: Fixed
release_note_required: true
---

- T1113 — Task finalization now reports verified committed closure truthfully when lock cleanup fails, with a separate pending/refused cleanup signal instead of saying the task is not closed.
  - Technical: Public output adds Cleanup; exit 5 signals closed-cleanup-pending. Exact-owner retry remains cleanup-only and notification stays independent.
  - Risk/Migration: No receipt migration or new launch authority. Source delivery does not install or adopt the change.
