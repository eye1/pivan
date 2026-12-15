---
task: T2219
category: Fixed
release_note_required: true
---

- T2219 — When you ask a task's session for more work after it has closed the task, that session now reopens the task and continues the work itself, instead of asking you to click Start.
  - Technical: the bundled task skill, CLI docs and Kanban run prompt say that follow-up requested in the task's live session continues there; `task-reopen` saves a next action that fits both that case and a later Start or Resume.
