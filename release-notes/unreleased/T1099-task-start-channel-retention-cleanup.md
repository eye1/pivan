---
task: T1099
pr: pending
category: Fixed
release_note_required: true
---

- T1099 — Task-start provisioning now performs conservative stale retained-channel cleanup before refusing a full channel root, while preserving active, recent, malformed and incomplete evidence.
  - Technical: Cleanup is limited to stale terminal task-start channels and fails closed with protected-evidence diagnostics when capacity remains full.
  - Risk/Migration: Existing installed apps need an updated build before blocked local channel roots gain this cleanup behavior; no live app-support cleanup runs during upgrade.
