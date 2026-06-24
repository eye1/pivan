---
task: T130
pr: pending
category: Changed
release_note_required: true
---
- T130 — Updated the Kanban session transition helper so Done transitions sync the task's epic INDEX.md row from checklist state before terminalization.
  - Risk/Migration: no user migration; the helper now fails fast if the harness progress sync step cannot run.
