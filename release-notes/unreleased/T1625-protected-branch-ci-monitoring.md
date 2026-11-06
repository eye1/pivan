---
task: T1625
pr: pending
category: Changed
release_note_required: true
---

- T1625 — Remote CI now follows protected branches of task-involved repositories instead of reopening historical task CI alarms. Details show branch/revision freshness, retained failures, recovery pending, run links and finite delivered-revision results separately from task completion.
  - Technical: Durable workspace-owned facts, bounded fair provider reads and canonical repository enrollment replace the per-task observer and task-history notification executor. Checked merge, explicit hosted coverage and whole-run repair admission remain independent.
  - Risk/Migration: Adopt matching app and harness participants together. Historical task packets and notification receipts are not rewritten or replayed; incompatible observations remain unavailable. Source delivery does not install/update the operator app or clear live incidents. Avoid rollback that revives retired executors.
