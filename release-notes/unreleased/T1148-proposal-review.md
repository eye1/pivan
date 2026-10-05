---
task: T1148
pr: pending
category: Added
release_note_required: true
---

- T1148 — Proposed tickets now remain visible in Kanban Intake, with a consistent **Review proposal** action on cards and task details. Review opens an exact-task, review-only session; it does not approve, finalize or start implementation.
  - Technical: Proposal status independently blocks Start, dispatcher execution and stale implementation Resume. Ordinary transient creation stubs stay hidden; unsupported records remain read-only.
  - Risk/Migration: No task-state migration or automatic approval. Explicit approval/finalization must precede a separate implementation Start.
