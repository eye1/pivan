---
task: T1032
pr: pending
category: Added
release_note_required: true
---

- T1032 — Sources worktree roots now offer confirmed **Remove worktree…**, with clear safety refusals instead of treating a checkout as an ordinary folder.
  - Technical: Fresh task ownership, activity, Git cleanliness and exact-head delivery checks run under shared lifecycle coordination. Local/remote branches, primary clones, task documents and scratch evidence are preserved; automatic seven-day retention is unchanged.
  - Risk/Migration: Requires a matching packaged app and harness runtime. Dirty editor buffers, live participants and unavailable ownership/delivery proof block removal; no existing worktrees are automatically adopted or force-deleted.
