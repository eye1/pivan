---
task: T347
pr: pending
category: Added
release_note_required: true
---

- T347 — Added a Cockpit Details tab that shows the live task with the same task-first detail content used by the Kanban detail rail.
  - Technical: extracts shared Kanban task detail content so Cockpit and Kanban reuse one renderer for status, handoff, PR/CI, branch, evidence, and transition/action sections.
  - Risk/Migration: none.
