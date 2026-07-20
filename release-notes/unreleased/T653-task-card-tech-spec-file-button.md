---
task: T653
pr: pending
category: Added
release_note_required: true
---
- T653 — Added a conditional **Tech Spec** button to Kanban task Details and Cockpit Details so operators can open a task's root `tech-spec.md` from the existing Task files shortcuts section without navigating away from the detail view.
  - Technical: Scans root `tech-spec.md` presence during workspace summary and renders the button only when the file exists; absent tasks keep the unchanged button set.
  - Risk/Migration: none.
