---
task: T498
pr: pending
category: Fixed
release_note_required: true
---
- T498 — Fixed the Kanban `My tasks` filter so it includes tasks created by the current workspace git user as well as tasks locked by that user.
  - Technical: parses canonical `**Created by:**` checklist metadata into task summaries and matches it alongside `.lock` ownership.
  - Risk/Migration: historical tasks without creator metadata continue to match by lock ownership only.
