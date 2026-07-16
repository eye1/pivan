---
task: T597
pr: pending
category: Fixed
release_note_required: true
---
- T597 — Restored a safe app-owned right-click Copy action for selected text while keeping the webview Reload context menu blocked.
  - Technical: Preserves custom app context menus and reload shortcut suppression while routing selected text through Pivan's own Copy action.
  - Risk/Migration: none.
