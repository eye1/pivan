---
task: T225
pr: pending
category: Changed
release_note_required: true
---
- T225 — Removed the Plan and Analysis columns from the Kanban board so created tickets enter Intake until activated, then move directly into Coding or later delivery lanes.
  - Technical: maps legacy `kanban.md` Plan/Analysis lane metadata into supported lanes and updates transition/scheduler/autonomy copy and tests.
  - Risk/Migration: existing task metadata is preserved; legacy Plan/Analysis cards are shown in Intake for not-started tasks or Coding for active tasks.
