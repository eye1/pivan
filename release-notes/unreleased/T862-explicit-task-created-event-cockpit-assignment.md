---
task: T862
pr: pending
category: Fixed
release_note_required: true
---

- T862 — Guided Create sessions associate published tasks through explicit native-validated receipts instead of Bash command and output parsing. Delayed delivery is retried, duplicate receipts are idempotent, and delivery failures are diagnosed without reporting a successfully published task as failed.
  - Risk/Migration: rebuild/relaunch both the app and packaged harness tooling; normal operators need an updated installer. Retained receipt recovery lasts 24 hours and does not change task selection or Cockpit visibility.
