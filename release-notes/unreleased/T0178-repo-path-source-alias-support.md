---
task: T0178
pr: pending
category: Fixed
release_note_required: true
---

- T0178 — Workspace-repository tasks can create native task source aliases from an explicit primary checkout path, allowing `task-check` validation to use the normal task-owned source evidence flow.
  - Technical: `task-source-setup` now accepts `--repo-path <absolute-primary-checkout>` with optional `--repo <name>` and forwards `--allow-dirty-primary` to the existing task-worktree guardrail.
  - Risk/Migration: Existing catalog `--repo` source setup remains compatible; callers must still use task-owned worktrees and clean validation evidence.
