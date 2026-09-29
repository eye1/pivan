---
task: T1077
pr: pending
category: Fixed
release_note_required: true
---

- T1077 — Complete tasks with normal retained histories without hitting the small completion-binding limit, and distinguish successful closure from a pending acknowledgment.
  - Technical: Bounded, record-specific readers and writers preserve history; acknowledgment-only retry requires retained original close-tail proof and native authority, without repeating task work or launching a successor twice.
  - Validation: Source recovery checks can verify changed Git trees for required post-integration validation without treating renamed heads or unchanged content as progress. Completion smoke retries only unacknowledged read-only observations, never Start actions.
  - Risk/Migration: Adopt app and packaged runtime together. Source delivery does not repair installed sessions or reconstruct missing proof for already-completed tasks.
