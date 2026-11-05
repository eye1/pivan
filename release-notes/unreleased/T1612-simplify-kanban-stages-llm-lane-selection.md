---
task: T1612
pr: pending
category: Changed
release_note_required: true
---

- T1612 — Simplified Kanban to Intake, Implementation, Validation, Delivery and Done, with one stage guide for model-selected dominant work rather than operational status.
  - Technical: Legacy Review/PR and Integrate records share Delivery; saved filters remain usable. Operational updates, Resume and worker outcomes preserve the selected stage and independent controls.
  - Risk/Migration: Schema-v1 wire values and history remain unchanged; no live migration. Updated stage aliases, prompts and writer behavior require a compatible app/runtime update, not merely merged source.
