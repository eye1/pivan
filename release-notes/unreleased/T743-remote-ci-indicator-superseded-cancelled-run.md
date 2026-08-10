---
task: T743
pr: pending
category: Fixed
release_note_required: true
---
- T743 — Remote CI hygiene now clears a stale cancelled-run failure when a later same-branch CI run succeeds and proves it includes the task changes.
  - Technical: Extends task-linked remote-CI observation to accept proven feature-branch coverage for successful runs while retaining conservative failure/unavailable states when coverage cannot be verified.
  - Risk/Migration: none.
