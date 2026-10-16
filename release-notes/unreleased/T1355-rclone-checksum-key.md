---
task: T1355
pr: pending
category: Fixed
release_note_required: true
---

- T1355 — Correct artifact-backup verification for rclone's lowercase `md5` response key, so a valid upload is recognized without weakening conflict protection.
  - Technical: Algorithm-key casing is normalized; missing, malformed, ambiguous or mismatching MD5 evidence and size/type conflicts still fail. Previously uploaded identical files are preserved and skipped on resumption.
  - Risk/Migration: No remote deletion, replacement or credential changes. Prior failed/partial upload observations remain retained.
