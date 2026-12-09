---
task: T2023
category: Added
release_note_required: true
---

- T2023 — Hourly cleanup now removes old Pivan temporary items and Node compile-cache files. Change the 24-hour default under App Settings → Scheduled cleanup expiration.
  - Risk/Migration: Keep the app and harness versions matched. An older harness can reject the new period saved by App Settings; the scheduler also requires matching effect declarations.
