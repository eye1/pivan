---
task: T0904
pr: pending
category: Fixed
release_note_required: true
---

- T0904 — Prevent automatic stale-process cleanup from probing other apps' data after workspace setup, avoiding unnecessary macOS privacy requests.
  - Technical: Scope working-directory and Git/config discovery before access; foreign or inaccessible process paths remain ineligible for automatic cleanup.
  - Risk/Migration: Update the installed Pivan harness runtime to receive this fix. Symlinked process directories are conservatively retained; no privacy grants or settings changes are needed.
