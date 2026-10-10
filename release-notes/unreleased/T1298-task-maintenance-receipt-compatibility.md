---
task: T1298
pr: pending
category: Fixed
release_note_required: true
---

- T1298 — Prevent Task maintenance from failing on retained ownership receipts from an earlier Pivan version.
  - Technical: Read historical schema-v2 Pi receipts conservatively alongside schema v1; surviving groups still protect the entire workspace, including receipts marked idle.
  - Risk/Migration: No receipt migration or retention-policy change. A compatible app/runtime update is required; source delivery does not install or restart Pivan.
