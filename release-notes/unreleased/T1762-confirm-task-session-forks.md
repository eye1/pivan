---
task: T1762
pr: pending
category: Changed
release_note_required: true
---

- T1762 — Forking a task or task-creation conversation now asks for confirmation first, explaining that the task keeps its link to the original conversation (or that automatic task-publication linking stops for guided Create) and that file changes are not rolled back. Cancel leaves the session untouched; ordinary sessions fork as before.
  - Technical: Session-interaction pre-fork confirmation (`PiForkConfirmDialog`) driven by explicit registered-session task/creator facts; the existing fork flow and native invalidation are unchanged.
