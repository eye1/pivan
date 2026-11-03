---
task: T1535
pr: pending
category: Changed
release_note_required: true
---

- T1535 — Remote CI Repair sessions now prioritize focused failure/regression checks and explain expensive validation by actual impact or required gates, without treating urgency as a waiver.
  - Technical: Preserves source-qualified evidence, asynchronous CI boundaries and existing assembly/safety requirements. New sessions require a compatible rebuilt app; running sessions are unchanged.
