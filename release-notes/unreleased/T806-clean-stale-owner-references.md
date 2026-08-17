---
task: T806
pr: pending
category: Changed
release_note_required: true
---
- T806 — Updated Pivan workspace scaffold metadata and owner/repo fixtures so current examples no longer point at the pre-cutover `spletnik` owner.
  - Technical: Generic parser fixtures now use neutral `example-org` owner values while the scaffold Kanban schema ID points at `eye1/pivan`.
  - Risk/Migration: Normal operators receive scaffold-template cleanup with the next source release or installer refresh.
