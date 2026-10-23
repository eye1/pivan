---
task: T1402
pr: pending
category: Fixed
release_note_required: true
---

- T1402 — Local content retention now explains its separate reviewed publication step; workspace sync identifies the actual blocking commit and task instead of blaming an unrelated cleanup trigger.
  - Technical: Task creation refuses unsafe unpublished ancestry before reservation and pins the verified publication commit, preventing unrelated concurrent commits from being pushed with a new ticket. Existing feature-worktree/PR recovery documents ancestry-preserving primary reconciliation.
  - Risk/Migration: Content remains local-only and excluded from automatic operational sync. A compatible app/helper update is required; no automatic publication, installation or Git-lock cleanup is added.
