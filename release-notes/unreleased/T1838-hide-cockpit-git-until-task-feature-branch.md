---
task: T1838
pr: pending
category: Fixed
release_note_required: true
---

- T1838 — Cockpit no longer offers a Git tab until the task records a repository feature branch, so tasks that have none (such as a guided Create session) no longer show an unusable Git view.
  - Technical: Git tab visibility and activation derive from the assigned task's recorded `featureBranch`; a saved Git selection falls back to Session without being rewritten, and no comparison work starts while hidden. Branch-backed Git review is unchanged.
  - Risk/Migration: tasks without a recorded feature branch, including older ones, no longer show Git. No data migration.
