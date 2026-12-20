---
task: T2355
category: Added
release_note_required: true
---

- T2355 — A Done handoff now shows how many LLM turns the session used, split by phase, with a short verdict on whether that was expected for the task or avoidable.
  - Technical: `task-finalize` prints the exact `LLM turns: N` count from the saved worker session (`unavailable` when unreadable); the closing session writes the phase split and verdict.
  - Risk/Migration: none; older runtimes print no line and the handoff omits it.
