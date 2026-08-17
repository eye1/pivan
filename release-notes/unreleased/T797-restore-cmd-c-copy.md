---
task: T797
pr: pending
category: Fixed
release_note_required: true
---
- T797 — Restored ordinary Cmd+C selected-text copy in the Pivan app and retired the fragile selected-text right-click Copy fallback.
  - Technical: keeps unsafe default webview context menus and reload shortcuts suppressed while routing copy through the keyboard shortcut path.
  - Risk/Migration: none.
