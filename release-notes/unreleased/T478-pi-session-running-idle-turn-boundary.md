---
task: T478
pr: pending
category: Fixed
release_note_required: true
---
- T478 — Fixed Pi session Running/Idle status so short pauses and `message_end` do not make active turns look Idle, while real turn completion switches to Idle promptly.
  - Technical: `pi-rpc:done` is now the shared turn boundary for Pi RPC and cockpit status, with duplicate backend `status idle` events de-duplicated after done.
  - Risk/Migration: none.
