---
task: T733
pr: pending
category: Changed
release_note_required: true
---
- T733 — Closing a completed Pivan task now automatically removes matching canonical `Blocked by:` lines from dependent tasks and moves unblocked dependents back to `Not started` when no blockers remain.
  - Technical: The finalization helper verifies and syncs every edited dependent checklist before releasing the completed task lock, and task indexes surface any remaining canonical blocker refs.
  - Risk/Migration: Existing noncanonical blocker prose is not changed; malformed dependent checklists stop finalization for manual repair.
