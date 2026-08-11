---
task: T752
pr: pending
category: Fixed
release_note_required: true
---
- T752 — Fixed Kanban close-ready task routing so dispatcher-managed runs hand off merged, validated evidence to the finalizer without pre-marking checklist Done/100 or Kanban Done/Complete.
  - Technical: Scheduler and transition helpers now use Review/PR + Done evidence pending as the single pre-final close-ready shape; `pivan-harness task-finalize` remains the owner of terminal Done/Complete mutations.
  - Risk/Migration: contributors need a rebuilt/reinstalled app or harness package to receive the packaged runtime and scaffold prompt update.
