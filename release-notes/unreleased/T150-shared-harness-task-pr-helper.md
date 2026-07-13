---
task: T150
pr: 427
category: Changed
release_note_required: true
---

- T150 — Pivan task runs now use one shared harness PR helper for every source worktree instead of relying on a RepoHub-only script.
  - Technical: Dispatcher guidance passes the source worktree explicitly to `scripts/agent/rh-task-pr.sh`; the RepoHub-local helper was removed.
  - Risk/Migration: Update active automation to invoke the shared helper from the `km-repo-tasks` harness checkout.
