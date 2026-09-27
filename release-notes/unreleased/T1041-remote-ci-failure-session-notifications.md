---
task: T1041
pr: pending
category: Added
release_note_required: true
---

- T1041 — Task-linked CI failures can notify the original implementation session, including a closed Done session, without opening its tab or starting repairs.
  - Use `/ci-notifications-ready` in that exact session to authorize notification at its current history position. Later conversation changes require fresh readiness; ambiguous older sessions remain queued.
  - Technical: provider-verified run attempts, durable deduplication and correlated acceptance receipts survive restart. Busy or operator-waiting sessions defer; missing histories never create replacement conversations.
  - Risk/Migration: no automatic repair, approval or task reopening. Uncertain deliveries are not blindly retried; no task-file migration or new monitoring timer.
