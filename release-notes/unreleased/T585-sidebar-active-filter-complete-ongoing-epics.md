---
task: T585
pr: pending
category: Fixed
release_note_required: true
---
- T585 — Sidebar Epics active-only filtering now hides ongoing epics whose tasks are all done or cancelled while keeping ongoing epics with active work visible.
  - Technical: Reuses existing terminal task status semantics in the Sidebar grouping helper.
  - Risk/Migration: none.
