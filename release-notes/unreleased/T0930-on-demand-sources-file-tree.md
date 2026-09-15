---
task: T0930
pr: pending
category: Added
release_note_required: true
---

- T0930 — Browse primary source clones and task worktrees in the Files sidebar beside Workspace, with existing editing, image preview and child create/delete operations.
  - Sources loads on expansion and explicit refresh, not background source watching. Dirty buffers survive refresh; filename search stays workspace-only.
  - Checkout roots are protected and source changes never enter workspace auto-sync. Symlink aliases are rejected; use the physical checkout tree.
