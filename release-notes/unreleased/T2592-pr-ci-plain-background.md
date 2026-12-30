---
task: T2592
category: Changed
release_note_required: true
---

- T2592 — The PR/CI list in task details shows on the plain background of the other sections, without its own blue box, in Kanban details and Cockpit.
  - Technical: removed background, border, border-radius and custom padding from `.kanban-pr-ci-evidence-list`; kept `container-type` so the Change size / CI time two-column query keeps its container.
  - Risk/Migration: none.
