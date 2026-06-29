---
task: T421
pr: pending
category: Fixed
release_note_required: true
---
- T421 — Startup readiness continue-anyway now switches cleanly to the app surface instead of leaving the setup wizard over app smoke screenshots.
  - Technical: The render policy hides the readiness wizard once continue-anyway is active while preserving the wizard when no workspace is available.
  - Risk/Migration: none.
