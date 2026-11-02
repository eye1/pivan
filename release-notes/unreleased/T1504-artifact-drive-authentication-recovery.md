---
task: T1504
pr: pending
category: Fixed
release_note_required: true
---

- T1504 — Proven Artifact Drive authentication failures now offer a private existing-remote reconnect guide directly from the backup widget, followed by saved-credential/read-only directory verification and a separate ordinary backup retry.
  - Technical: Conservative structured authentication diagnostics suppress provider output; native identity-bound recovery excludes overlapping backups and preserves unrelated configuration. Normal folder-job token rotation is no longer discarded with temporary configuration pins.
  - Risk/Migration: Recovery currently supports rclone 1.75.2 and requires deliberate private Terminal/browser participation. Access verification is not backup success; source delivery does not install the feature, change Google policy or authorize live backup writes.
