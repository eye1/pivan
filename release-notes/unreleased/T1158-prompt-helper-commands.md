---
task: T1158
pr: pending
category: Changed
release_note_required: true
---

- T1158 — Kanban task prompts use named harness commands for lane transitions and screenshot PR assets instead of asking agents to locate scripts.
  - Technical: Asset promotion requires an explicit source worktree; packaged helpers preserve existing metadata, safeguards and authenticated review links.
  - Risk/Migration: Requires a compatible app and harness runtime upgrade together. No installed runtime upgrade is performed by this change.
