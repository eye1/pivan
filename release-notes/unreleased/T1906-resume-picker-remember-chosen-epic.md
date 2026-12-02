---
task: T1906
category: Changed
release_note_required: true
---

- T1906 — Choosing an epic in New AI Session → Resume existing session is now remembered, so reopening the dialog and Create task / Epic assistant start from that epic. Choosing All still narrows only the open dialog.
  - Technical: Resume's real-epic choice now dispatches the existing `newSessionEpicChosen` writer; All stays dialog-local.
  - Risk/Migration: none.
