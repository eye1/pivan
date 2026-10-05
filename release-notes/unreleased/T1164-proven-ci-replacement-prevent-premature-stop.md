---
task: T1164
pr: pending
category: Fixed
release_note_required: true
---

- T1164 — Prevent an older cancelled hosted-CI run from stopping eligible work when a newer queued/running run demonstrably covers the same task contract.
  - Pending stays pending, cancelled history remains inspectable, and genuine failures, hosted-CI requirements and Stop/Pause gates remain authoritative.
  - Risk/Migration: no schema migration or automatic recovery of previously stopped sessions; installed behavior requires a separately authorized supported update.
