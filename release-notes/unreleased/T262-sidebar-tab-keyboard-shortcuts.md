---
task: T262
pr: pending
category: Added
release_note_required: true
---
- T262 — Added `⌘1`, `⌘2`, and `⌘3` shortcuts for switching the Sidebar between Tasks, Files, and Diff, with visible tab hints and About dialog documentation.
  - Technical: Shortcuts are command-only global capture gestures so they work while inputs or the Pi prompt are focused, and the Diff shortcut preserves the existing guarded cleanup path.
  - Risk/Migration: none.
