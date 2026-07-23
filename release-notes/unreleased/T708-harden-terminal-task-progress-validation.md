---
task: T708
pr: pending
category: Fixed
release_note_required: true
---
- T708 — Hardened Pivan task validation so Done-lane Kanban state is no longer treated as clean when the canonical checklist still reports incomplete progress.
  - Technical: Checklist verification now requires `✅ Done` tasks to be 100%, and harness/Kanban terminal helpers reject persisted Done-lane state unless checklist status and progress match.
  - Risk/Migration: Previously persisted mismatched Done-lane tasks must be repaired or finalized before validation will pass.
