---
task: T718
pr: pending
category: Internal
release_note_required: true
---
- T718 — Added a local-full regression guard that proves Pivan workspace, repositories, and worktree root variables are stripped before isolated validation children run.
  - Technical: exercises the local-full root-isolation helper under test-owned sentinel roots.
  - Risk/Migration: none.
