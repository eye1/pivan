---
task: T1373
pr: pending
category: Fixed
release_note_required: true
---

- T1373 — Remote CI recognizes provider-proven successful reruns without leaving stale failure alarms, while retaining original failures and separate successful attempts.
  - Technical: Attempt-bound job and applicability evidence also supports failed-jobs-only reruns; missing or ambiguous proof remains unresolved.
  - Risk/Migration: Requires a compatible app update; source delivery does not change installed monitoring or live task records.
