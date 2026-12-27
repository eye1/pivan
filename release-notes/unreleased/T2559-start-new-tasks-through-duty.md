---
task: T2559
category: Changed
release_note_required: true
---

- T2559 — Create task only plans and publishes. Choose an open epic assistant or leave it to Duty; with Autostart on, whoever looks after the task checks the plan and starts it. The assistant hears when the plan is ready, not during clarification.
  - Tasks that were waiting for the old automatic start are not picked up at upgrade. Check Kanban and start them manually if no worker exists.
