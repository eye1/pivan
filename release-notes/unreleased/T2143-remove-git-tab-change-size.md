---
task: T2143
category: Removed
release_note_required: true
---

- T2143 — The Cockpit Git tab no longer shows a live, unsaved **Change size** panel. Recorded PR change sizes in task details and Done handoffs are unchanged.
  - Technical: removed the `git.change-size` app operation, the `observe_change_size` Tauri command and the harness worktree measurement behind it.
