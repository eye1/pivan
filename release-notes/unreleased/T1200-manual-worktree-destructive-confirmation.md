---
task: T1200
pr: pending
category: Changed
release_note_required: true
---

- T1200 — Sources can remove a physically verified worktree after explicit confirmation of permanent file loss and running-work disruption, without requiring task-history repair, clean files or settled sessions.
  - Technical: Exact identity and destructive intent are checked through the native/helper boundary; primary clones, unrelated paths, branch refs, task documents and scratch remain protected. Open editor buffers are retained read-only for recovery. Automatic cleanup stays conservative.
  - Risk/Migration: Modified/untracked files can be permanently lost and active work disrupted; detached-only commits may become unreachable. Requires matching app/helper adoption through a separate release/install; no live worktree is removed by source delivery.
