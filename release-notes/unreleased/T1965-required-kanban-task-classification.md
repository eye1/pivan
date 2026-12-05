---
task: T1965
category: Changed
release_note_required: true
---

- T1965 — Guided Create classifies new tasks, and Kanban and Cockpit Details show their Type and Area.
  - Risk/Migration: Every existing Kanban record needs both values before upgrading. [Classify existing tasks](https://github.com/eye1/pivan/blob/main/docs/kanban-workflows.md#classify-existing-tasks) and recheck tickets created with older runtimes during the changeover.
