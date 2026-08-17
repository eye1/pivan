---
task: T799
pr: pending
category: Fixed
release_note_required: true
---
- T799 — Fixed Cockpit detection for Create task sessions that publish a task through the canonical stub helper while tail-limiting helper output.
  - Technical: Accepts only the safe `2>&1 | tail -N` output limiter around validated `pivan-harness create-task-stub ... --json` evidence; unrelated shell pipes remain rejected.
  - Risk/Migration: none.
