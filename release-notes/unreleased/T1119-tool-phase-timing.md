---
task: T1119
pr: pending
category: Fixed
release_note_required: true
---

- T1119 — Tool timing now distinguishes argument Preparation from frontend-observed Execution, while keeping the existing Total-based ranking and 5s threshold. The timing tooltip explains the intervals and their limits.
  - Risk/Migration: Historical or incomplete phase observations show Unavailable; legacy durations are not reinterpreted or migrated. Live pending timers retain their original start.
