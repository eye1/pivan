---
task: T1215
pr: pending
category: Fixed
release_note_required: true
---

- T1215 — Harness Check no longer rejects otherwise valid retained task locks merely because an execution failed, ended or has no scheduler outcome.
  - Technical: In progress and Blocked ownership remains read-only and independent of every valid scheduler state; schema and terminal safety checks are unchanged.
  - Risk/Migration: No task migration or lock cleanup. Installed Check gains this behavior only after a compatible release/install.
