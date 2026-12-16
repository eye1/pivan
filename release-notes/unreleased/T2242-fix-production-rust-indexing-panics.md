---
task: T2242
category: Fixed
release_note_required: true
---

- T2242 — Workspace folders with non-ASCII names (e.g. accented epic folder names) no longer crash the file watcher or workspace path parsers; they are ignored rather than causing a panic.
  - Technical: Replaced byte-range string slicing in `file_watcher/scoped.rs` `is_task_folder` and in nine other workspace path parsers with safe `get`/slice-pattern access; the macOS kqueue event-slice also uses checked access. Focused invalid-input unit tests added.
  - Risk/Migration: none. Valid ASCII workspace paths behave identically.
