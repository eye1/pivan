---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Confirmed worktree removal no longer mistakes an inactive primary-sync coordination file for an active Git operation.
  - Technical: Inspection and removal acquire the persistent advisory lock, preserve its file and refuse active locks, unsafe identities and ordinary Git locks. Coordination remains held through removal.
  - Risk/Migration: Requires a compatible installed harness update. Source delivery alone does not update the helper; branch refs, task evidence and existing destructive confirmation remain unchanged.
