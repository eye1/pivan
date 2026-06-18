---
task: T296
pr: pending
category: Added
release_note_required: true
---
- T296 — Added a Files sidebar context-menu action to open files with the operating system's default app without changing normal RepoHub tab-opening behavior.
  - Technical: Reuses the existing validated workspace default-app open command through a typed thunk; the dev smoke bridge can now dispatch context-menu events for this menu flow.
  - Risk/Migration: none.
