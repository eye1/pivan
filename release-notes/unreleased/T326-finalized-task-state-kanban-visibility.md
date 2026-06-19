---
task: T326
pr: pending
category: Fixed
release_note_required: true
---

- T326 — Hid remote-published task-creation stubs from Kanban until the ticket is finalized, and blocked Start task actions for unfinalized stubs.
  - Technical: workspace scans expose a task creation state derived from the checklist marker or known stub placeholders; Kanban and dispatcher eligibility treat legacy markerless tasks as finalized.
  - Risk/Migration: existing tasks without the new marker remain visible/runnable unless they match the known helper stub placeholder text.
