---
task: T0192
pr: pending
category: Fixed
release_note_required: true
---

- T0192 — Allow confirmed worktree-removal inspection when an inactive task-ID migration coordination file remains, and name real lock blockers so Recheck is actionable.
  - Technical: Hold both exact persistent migration and primary-sync advisory locks through inspection/removal, preserving their bytes and identities. Active coordination, unsafe files, unknown Git locks and changed worktree identities still refuse removal.
  - Risk/Migration: No automatic lock deletion or cleanup-policy change. Requires a compatible app/helper update; source delivery does not update an installed app.
