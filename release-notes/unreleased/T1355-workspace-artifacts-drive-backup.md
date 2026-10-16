---
task: T1355
pr: pending
category: Added
release_note_required: true
---

- T1355 — Keep large retained outputs in ignored workspace `artifacts/`, separate from disposable scratch, with optional manually invoked private Google Drive backup.
  - Technical: Explicit catalog preview/apply uses optional rclone, immutable checksum copy, conflict refusal and independent size/MD5 verification. Fresh workspaces create an empty artifact directory; credentials use a narrowly ignored private directory.
  - Risk/Migration: Existing outputs are not automatically migrated. Authentication is operator-assisted; source delivery does not upgrade or restart the installed app. Local-only files are not backed up until verified upload.
