---
task: T1293
pr: pending
category: Fixed
release_note_required: true
---

- T1293 — Normal task histories can complete acknowledgment without losing their original completion binding.
  - Technical: Python and native metadata readers agree on a 1 MiB encoded-byte ceiling, check actual bounded reads, and preserve smaller capability/request limits and immutable publication.
  - Risk/Migration: Requires matching app/runtime adoption; no live acknowledgment replay, worker-success rewrite, installation or historical-task migration.
