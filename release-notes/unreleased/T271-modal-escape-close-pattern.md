---
task: T271
pr: pending
category: Changed
release_note_required: true
---
- T271 — Modal dialogs now close with Escape, covering Create task, About, App Settings, and Pi session Settings while preserving existing button and backdrop behavior.
  - Technical: Adds a shared modal Escape-close hook used by the affected dialogs.
  - Risk/Migration: none.
