---
task: T0988
pr: pending
category: Internal
release_note_required: true
---

- T0988 — Make local Check, remote CI observation, retained error history and daily maintenance independently testable without changing their behavior or authority.
  - Technical: Separate pure classification and application orchestration from native timers, helper calls, history storage and event delivery; preserve connected regression coverage.
  - Risk/Migration: No persisted schema, cadence, merge eligibility or retention-policy changes; no data migration.
