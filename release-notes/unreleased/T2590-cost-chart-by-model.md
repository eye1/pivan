---
task: T2590
category: Added
release_note_required: true
---

- T2590 — The Kanban analytics cost chart now switches between session type and model, including past sessions whose transcripts still exist.
  - Technical: the saved daily cost file is converted to version 2; an untouched version 1 copy is kept and transcripts are read again once in the background.
  - Risk/Migration: an older Pivan moves the converted file aside and rebuilds from the transcripts still on disk.
