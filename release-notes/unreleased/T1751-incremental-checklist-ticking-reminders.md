---
task: T1751
pr: pending
category: Changed
release_note_required: true
---

- T1751 — Task runs are now told plainly to tick each checklist item as soon as it is finished, and `kanban-transition`, `trace append`, `task-pr` and `task-finalize` print the checklist position (ticked/total, next item, time since the last checklist change) for In-progress Kanban tasks, with a warning when work reaches Validation/Delivery with nothing ticked or closes with unchecked items.
  - Technical: The bundled `rh-task` skill and Kanban dispatcher prompt state the tick-when-finished rule once; a shared read-only `checklist_reminder.py` prints the advisory after each command's own result.
  - Risk/Migration: none; the reminder is advisory output only and never refuses, changes exit codes, writes files or alters machine-readable output. Sessions see it after a released install.
