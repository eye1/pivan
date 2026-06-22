---
task: T367
pr: 228
category: Changed
release_note_required: true
---
- T367 / PR #228 — Cockpit General read-widget file/name text now opens the corresponding file in a RepoHub editor tab.
  - Technical: wires Markdown and Skills/commands read rows through the existing in-app `openFile` path while leaving read metadata display-only.
  - Risk/Migration: none.
