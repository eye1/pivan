---
task: T279
pr: pending
category: Changed
release_note_required: true
---
- T279 — Replaced the Sidebar Tasks, Files, and Diff tab text labels with compact icons while keeping the visible `⌘1`, `⌘2`, and `⌘3` shortcut hints.
  - Technical: Button titles and accessible names still expose the full tab labels and shortcut text, and Diff activation continues to use the existing guarded cleanup path.
  - Risk/Migration: none.
