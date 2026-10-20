---
task: T1368
pr: pending
category: Fixed
release_note_required: true
---

- T1368 — Let inactive Web Inspector snapshots finish asynchronously without issuing another camera request, and distinguish snapshot-completion timeouts from Export-readiness timeouts.
  - Technical: Completion observation is bounded to 60 seconds within the existing capture duration and resource limits; ordinary UI acknowledgments remain bounded to eight seconds. Late acknowledgments cannot bypass cancellation or deadlines.
  - Risk/Migration: Native opt-in and capture safety gates remain unchanged. Capture readiness is not proof of a memory leak, repaired memory growth, or production-heap safety.
