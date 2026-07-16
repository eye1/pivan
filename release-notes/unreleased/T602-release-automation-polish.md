---
task: T602
pr: pending
category: Changed
release_note_required: true
---
- T602 — Improved the release helper so release managers can capture readiness, publish, and local-install evidence as structured summaries instead of scraping long build logs.
  - Technical: adds non-mutating release status, publish summary JSON, and local install verification commands while keeping tag/GitHub release publication behind explicit execution and approval gates.
  - Risk/Migration: none.
