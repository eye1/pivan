---
task: T2559
category: Changed
release_note_required: true
---

- T2559 — Create task only plans and publishes. With Autostart on, Duty checks the plan and chooses how to start it; the dialog keeps only the planning model choice.
  - Tasks that were waiting for the old automatic start are not picked up at upgrade. Check Kanban and start them manually if no worker exists.
