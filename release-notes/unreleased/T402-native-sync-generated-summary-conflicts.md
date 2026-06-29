---
task: T402
pr: pending
category: Fixed
release_note_required: true
---
- T402 — Native harness sync now auto-recovers from safe generated summary drift during primary checkout alignment while preserving local task state.
  - Technical: The resolver restores and regenerates `README.md`, epic `INDEX.md`, and status-only epic `epic.md` changes before continuing fast-forward sync.
  - Risk/Migration: none.
