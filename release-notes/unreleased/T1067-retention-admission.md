---
task: T1067
pr: pending
category: Fixed
release_note_required: true
---

- T1067 — Limit background scratch cleanup to small batches so large task folders do not hold workspace admission throughout their deletion, blocking guided creation, Git cleanup and local Check.
  - Technical: Immediate and expired scratch cleanup yield between sweeps, report deferred entries, and repeat existing safety checks before further deletion.
  - Risk/Migration: Large scratch trees may need multiple cleanup opportunities. Requires an updated installed harness; no retention-ledger reset or manual lock removal is needed.
