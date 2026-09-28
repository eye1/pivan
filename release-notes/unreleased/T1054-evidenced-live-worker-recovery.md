---
task: T1054
pr: pending
category: Added
release_note_required: true
---

- T1054 — Compatible live task workers can recover bookkeeping after native-recorded local check failures are resolved, without another operator reply or replacement worker.
  - Technical: Fresh-launch required-check contracts, native task/revision-bound execution receipts and serialized recovery preserve failure history, identity, Stop/Pause and remaining gates. Explicit smoke cancellation remains cancellation, not a test pass.
  - Risk/Migration: Requires coordinated app/helper adoption and a fresh task-bound channel with its declared check contract. Existing channels and unregistered failures are not backfilled; source delivery does not update an already-running app.
