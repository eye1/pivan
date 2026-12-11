---
task: T2078
category: Fixed
release_note_required: true
---

- T2078 — Kanban workers now close finished tasks with the task finalizer instead of first marking the worker as succeeded, so the card no longer shows a premature worker success.
  - Technical: dispatcher prompt §5 lists only the unfinished stop reasons (`needs-operator`, `blocked`, `ci-failed`, `validation-failed`) and routes finished work to `task-finalize`; `kanban-transition --phase done` preset unchanged.
  - Risk/Migration: none.
