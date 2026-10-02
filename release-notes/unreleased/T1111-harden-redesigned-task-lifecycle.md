---
task: T1111
pr: pending
category: Fixed
release_note_required: true
---

- T1111 — Harden redesigned task checks and completion: honor revocation at check launch and fast exit, require complete recorded PR proof, keep dry-runs read-only, and commit closure before releasing its lock with safe interrupted-unlock retry.
  - Completed and cancelled task history no longer invokes live source/evidence assessment after cleanup.
  - Risk/Migration: coordinated app/harness update required; source delivery does not migrate active sessions or install the new runtime.
