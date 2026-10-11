---
task: T1308
pr: pending
category: Changed
release_note_required: true
---

- T1308 — Proposed harness-improvement stubs now use the same safe publisher as normal tasks, preserving creator/timestamp metadata and publication recovery.
  - Technical: `create-task-stub --status proposed` is E0001-only; the unchanged default is `not-started`. Proposal guidance and the canonical metadata reference are aligned.
  - Risk/Migration: Layer + cost approval and Start remain separate. Older installed helpers require a coordinated app/harness upgrade; no historical tasks are rewritten.
