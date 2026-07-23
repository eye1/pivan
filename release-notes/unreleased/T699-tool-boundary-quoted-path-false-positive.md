---
task: T699
pr: pending
category: Fixed
release_note_required: true
---
- T699 — Fixed Pivan's Pi tool boundary guard so helper commands that quote exact app-owned repository or worktree paths under Application Support are no longer blocked as broad Library access.
  - Technical: Bash path extraction now preserves known macOS spaced path segments before fallback token scanning while keeping broad privacy-root blocks intact.
  - Risk/Migration: none.
