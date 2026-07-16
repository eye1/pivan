---
task: T593
pr: pending
category: Removed
release_note_required: true
---
- T593 — Removed broad reload and refresh controls that could reset the Pivan UI, leaving refresh available only for an individual open file.
  - Technical: blocks default webview reload shortcuts/context menus and removes surface-level refresh buttons from Sidebar, Kanban, Cockpit, and diff views.
  - Risk/Migration: none.
