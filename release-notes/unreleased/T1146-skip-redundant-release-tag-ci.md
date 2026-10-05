---
task: T1146
pr: pending
category: Changed
release_note_required: true
---

- T1146 — Routine CI now runs only for branch pushes, avoiding redundant release-tag and other tag-triggered runs.
  - Technical: An explicit all-branch push filter preserves main, feature and nested branch validation and existing concurrency behavior.
  - Risk/Migration: Release artifact, signature, checksum and publication verification are unchanged; no release or installation is performed by this change.
