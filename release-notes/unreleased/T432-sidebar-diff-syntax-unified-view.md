---
task: T432
pr: pending
category: Changed
release_note_required: true
---
- T432 — Sidebar Diff git diff tabs now use a unified single-column view with syntax highlighting for supported source files.
  - Technical: reuses the shared read-only diff syntax highlighter opt-in path and preserves plaintext fallback for unsupported files.
  - Risk/Migration: none.
