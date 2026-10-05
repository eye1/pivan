---
task: T1154
pr: pending
category: Fixed
release_note_required: true
---

- T1154 — Closed task-start history no longer accumulates into a lifetime startup limit. Safe historical channels retire automatically into a bounded private archive; live workers and uncertain or unknown launch evidence stay protected.
  - A confirmed pre-spawn startup rejection records the real failure and releases only that attempt's claim, allowing normal Start after the error is corrected without automatically launching a duplicate worker.
  - Risk/Migration: old channels without inactivity proof remain protected and require reviewed recovery. Existing uncertain claims are not cleared; installation/restart is separate from source delivery.
