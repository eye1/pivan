---
task: T501
pr: pending
category: Changed
release_note_required: true
---
- T501 — Editor toolbar Create task and New Pi Session buttons now show visible shortcut badges (⌘⇧T and ⌘⇧N), matching the Cockpit/Kanban shortcut badge pattern.
  - Technical: added `.editor-action-btn--icon-shortcut` CSS modifier and `.editor-action-shortcut` spans to the two toolbar buttons with no behavior or layout changes.
  - Risk/Migration: none.
