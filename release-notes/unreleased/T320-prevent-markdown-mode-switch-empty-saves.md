---
task: T320
pr: 186
category: Fixed
release_note_required: true
---
- T320 / PR #186 — Fixed a markdown editor lifecycle race that could save an editable project Markdown file as empty when switching between source, preview, and split modes.
  - Technical: preview-only mode now releases Monaco editor state explicitly, clears stale editor handles before later autosave/preview snapshots, and preserves intentional all-content deletions.
  - Risk/Migration: none.
