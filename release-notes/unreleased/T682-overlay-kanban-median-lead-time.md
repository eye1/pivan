---
task: T682
pr: pending
category: Added
release_note_required: true
---

- T682 — Added median lead-time markers and sample-quality details to the Kanban Velocity chart so operators can compare completion volume with delivery speed in the same view.
  - Technical: uses existing full task creation timestamps and excludes date-only, missing, malformed, or inverted samples without changing completion bars.
  - Risk/Migration: no automatic timestamp migration is added; the task-time selected-workspace audit found no date-only creation values to repair.
