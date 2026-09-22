---
task: T0992
pr: pending
category: Fixed
release_note_required: true
---

- T0992 — Closing a session while it starts no longer lets a late frontend completion restore and select the closed tab.
  - Technical: Session launch, guided creation, close and preference sequencing now have independently testable frontend owners; intake, naming and prompt APIs retain their behavior.
  - Risk/Migration: No data migration or native process ownership change.
