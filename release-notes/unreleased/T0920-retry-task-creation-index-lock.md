---
task: T0920
pr: pending
category: Fixed
release_note_required: true
---

- T0920 — Task creation automatically retries transient Git index-lock contention during staging instead of requiring a session nudge.
  - Technical: Staging recovery shares a bounded 10-second budget across publication attempts, preserves staged-path checks, and reports persistent contention or incomplete cleanup without removing Git locks.
  - Risk/Migration: Packaged helper changes require a later released installer/reinstall; no automatic lock repair or app restart is performed.
