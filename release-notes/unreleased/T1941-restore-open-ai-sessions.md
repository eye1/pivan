---
task: T1941
category: Added
release_note_required: true
---

- T1941 — Pivan reopens the AI sessions that were open in your workspace when you start it again, each with its history. Sessions that were running get one "Continue from where you left off." message. Turn it off in App Settings → AI sessions → Reopen AI sessions on launch.
  - Technical: reuses exact-file Resume and Kanban Resume in the background; a per-workspace record in `localStorage` is kept current without an exit handler and restore runs once per native process.
  - Risk/Migration: on by default; a missing history file or an ineligible task is skipped with a notice.
