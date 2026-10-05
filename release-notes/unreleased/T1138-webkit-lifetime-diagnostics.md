---
task: T1138
pr: pending
category: Fixed
release_note_required: true
---

- T1138 — Restore best-effort protection against inactive WebKit view suspension and bounded native lifecycle diagnostics.
  - Technical: The main view disables background throttling; private rotating logs record only native boot, document, window and WebContent termination facts. Existing worker exclusion and exact-file Resume remain unchanged.
  - Risk/Migration: Background resource use may increase. This is not a universal crash or sleep/wake fix; source delivery does not install the update.
