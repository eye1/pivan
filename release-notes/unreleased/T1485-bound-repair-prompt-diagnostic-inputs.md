---
task: T1485
pr: pending
category: Fixed
release_note_required: true
---

- T1485 — Repair sessions now distinguish supplied diagnostic text from instructions and keep Remote CI, local Check and harness-sync snapshots within explicit display budgets, including scheduler errors and long changed-file paths.
  - Risk/Migration: Repair permissions and original observations are unchanged; new prompts require a rebuilt compatible app.
