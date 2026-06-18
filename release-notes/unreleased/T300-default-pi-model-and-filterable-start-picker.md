---
task: T300
pr: pending
category: Added
release_note_required: true
---
- T300 — Added an App Settings default Pi model preference for fresh GUI-launched Pi sessions and made the Kanban Start model override picker filterable for large model lists.
  - Technical: The GUI-local default is validated against available Pi models before launch; unavailable saved defaults fall back to Pi default without sending stale `set_model` commands.
  - Risk/Migration: none.
