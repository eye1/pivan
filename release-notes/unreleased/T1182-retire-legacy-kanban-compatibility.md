---
task: T1182
pr: pending
category: Removed
release_note_required: true
---

- T1182 — Completed tasks in the migrated workspace now use ordinary Kanban metadata for details, PRs and execution-time statistics, without separate schema2/3 compatibility paths.
  - Technical: Removed historical display/timing projections and CLI/manual-worktree archive adapters; strict unsupported-schema, execution and resource safeguards remain.
  - Risk/Migration: The selected workspace's 41 records were converted separately with byte-exact archives, preserving failures and scheduler claims. Other legacy workspaces require reviewed conversion before adopting this runtime. No automatic migration, installation or cleanup permission is implied; T1107's restored stored-start sample is an explicitly accepted analytics change.
