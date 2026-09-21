---
task: T0970
pr: pending
category: Fixed
release_note_required: true
---

- T0970 — Local Check and strict harness validation now accept normal retained active task locks, including tasks waiting for operator input. No lock removal is needed for these expected states.
  - Technical: Malformed locks, invalid schema, and terminal-state guards remain strict; validation does not change task files.
  - Risk/Migration: Upgrade through the normal Pivan installer to receive the packaged validator fix. No task-state migration is required.
