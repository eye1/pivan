---
task: T1184
pr: pending
category: Fixed
release_note_required: true
---

- T1184 — Restored recorded Cockpit edits on selected-session Resume without waiting for inferred-task artifact reads.
  - Technical: Historical edit facts publish independently of task loading; cancelled launches reject late history, while task-activation errors remain visible.
  - Risk/Migration: No session-history or persisted-schema changes.
