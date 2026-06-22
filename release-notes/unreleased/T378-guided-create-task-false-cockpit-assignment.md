---
task: T378
pr: pending
category: Fixed
release_note_required: true
---

- T378 — Guided Create task sessions no longer show unrelated existing task artifacts in Cockpit when duplicate scans or prompt context mention prior tasks.
  - Technical: guided-create Pi RPC sessions now bypass heuristic task inference and live `.lock` activation unless an explicit task context is present.
  - Risk/Migration: none.
