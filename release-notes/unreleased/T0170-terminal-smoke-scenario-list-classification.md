---
task: T0170
pr: pending
category: Fixed
release_note_required: true
---

- T0170 — Passing terminal smoke summaries can retain the supported normal/narrow/wrapped/error scenario list without falsely reporting an execution failure.
  - Technical: Recognizes a complete explicitly passed scenario-list assertion; genuine neighboring failures, missing evidence and structured close gates remain authoritative.
  - Risk/Migration: No task-history rewrite or schema change. Available to installed operators through a later compatible Pivan installer update.
