---
task: T0928
pr: pending
category: Fixed
release_note_required: true
---

- T0928 — Free WebContent memory now waits for visible confirmation before cleanup or restart, preserves active-work protections, and keeps the selected workspace on relaunch.
  - Technical: Avoid the asynchronous native-confirm Promise fallthrough; recheck current safety state before handoff, report restart preparation errors without closing, and let the replacement wait for its launching parent without bypassing the production single-instance lock.
  - Risk/Migration: No workspace migration. A later app update is required to receive this repair.
