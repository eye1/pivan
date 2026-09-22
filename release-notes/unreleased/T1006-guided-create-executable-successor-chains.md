---
task: T1006
pr: pending
category: Fixed
release_note_required: true
---

- T1006 — Guided task creation now instructs both prompt paths to declare and verify explicitly requested executable chains even when autostart is off, and to clarify dependency-only ambiguity.
  - Technical: Shared intake/verification/reporting guidance separates declarations from consent; isolated regressions cover the thirteen-ticket missing-link case and metadata preservation.
  - Risk/Migration: Updated app prompts and scaffold guidance require the normal coordinated update; this does not repair, approve or start existing chains.
