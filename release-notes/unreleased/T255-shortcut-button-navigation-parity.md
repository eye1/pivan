---
task: T255
pr: pending
category: Fixed
release_note_required: true
---
- T255 — Fixed Cockpit and Kanban shortcuts so they match the editor toolbar controls and no longer reveal stale file or AI-message tabs when opening those surfaces.
  - Technical: Routes the Cockpit shortcut through the same Kanban-overlay-aware handler as the toolbar and makes the Kanban shortcut/button open-idempotent.
  - Risk/Migration: none.
