---
task: T236
pr: pending
category: Fixed
release_note_required: true
---
- T236 — Kept the About dialog's bottom Close action visible while the dialog content scrolls.
  - Technical: The existing About action row is now sticky inside the About modal scroll container, preserving Copy diagnostics, links, backdrop close, and dialog content.
  - Risk/Migration: none.
