---
task: T278
pr: pending
category: Fixed
release_note_required: true
---
- T278 — Restored normal macOS window dragging with a visible top drag strip in the RepoHub GUI window.
  - Technical: adds a shared app-shell Tauri drag region and grants the Tauri window start-dragging permission so the behavior applies in dev and production builds without changing panel resize or layout behavior.
  - Risk/Migration: none.
