---
task: T2476
category: Added
release_note_required: true
---

- T2476 — Turn on **Duty** for an epic and Pivan picks up finished tasks and friction that no coordinator watches.
  - Technical: one short-lived session per epic, marked Duty, with a narrow permission; it closes itself when nothing is left.
  - Risk/Migration: off by default. Needs matching app and runtime versions.
