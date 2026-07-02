---
task: T469
pr: 346
category: Fixed
release_note_required: true
---
- T469 — Kanban Resume now only shows the `resume available` badge and Resume action when `kanban.md` records a preserved Pi session path that exists on the current machine.
  - Technical: board/detail availability and the Resume click path both require the recorded `Pi session path`; the UI no longer scans Pi session history by `Pi session name`.
  - Risk/Migration: interrupted runs without a recorded `Pi session path`, or with a path from another machine, no longer appear resumable until a local path is recorded.
