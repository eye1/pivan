---
task: T1260
pr: pending
category: Changed
release_note_required: true
---

- T1260 — Kanban task sessions are instructed to explain unfinished stops in plain language: what was done, why work stopped, and exactly what you need to do next—or who owns the wait when no action is needed.
  - Technical: Aligns the bundled dispatcher prompt and synchronous renderer; successful completion reporting and execution permissions are unchanged.
  - Risk/Migration: Applies to newly rendered prompts after an app update, not historical sessions; actual model wording can vary.
