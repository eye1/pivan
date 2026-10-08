---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Release abandoned session callbacks when shared event-listener setup fails, rather than retaining them and poisoning later subscriptions with the failed promise.
  - Technical: Clear only the failed shared listener's JavaScript handlers/promise and matching registry entry, preserving the original rejection and existing successful sharing/disposal. A later explicit subscription may try fresh setup; no automatic retry or uncertain native cleanup.
  - Risk/Migration: No session recovery, worker ownership, native API or UI intent change. This is a reproduced conditional retention fix, not attribution of the observed multi-GiB growth or proof that all SDK/native resources are released. No restart, forced GC or live heap profiling is included.
