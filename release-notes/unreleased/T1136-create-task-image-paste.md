---
task: T1136
pr: pending
category: Fixed
release_note_required: true
---

- T1136 — Restore screenshot paste in Create task, including image-only ideas, previews and removal without changing text paste or task-start consent.
  - Technical: Creator-owned image copies survive intake cleanup; the clarification prompt requires verified task-local retained inputs before finalization or an opted-in handoff.
  - Risk/Migration: Keep the creator session open until retention is confirmed. No runtime installation or workspace migration is included.
