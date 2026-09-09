---
task: T0898
pr: pending
category: Changed
release_note_required: true
---

- T0898 — Keep new task scratch and source aliases together under workspace-root `tmp/<epic-id>/<task-id>/`, with a root-only check and explicit inactive legacy cleanup tooling.
  - Technical: Pi shell context and harness source setup share canonical path and bounded legacy-exception rules; cleanup rechecks task/process state and protects tracked files, physical worktrees and symlink targets.
  - Risk/Migration: Install/rebuild and relaunch the matching app and harness before rollout. Inventory and explicitly register pre-existing active legacy paths; never interrupt live tasks. Inactive scratch cleanup is explicit and irreversible, including old evidence. See `docs/task-scratch.md`.
