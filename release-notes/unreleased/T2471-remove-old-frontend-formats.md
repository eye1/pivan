---
task: T2471
category: Removed
release_note_required: true
---

- T2471 — Removed support for old formats and names in the interface and task records.
  - Technical: old default-model preference keys, `repohub-questionnaire` blocks, total-only memory points, the Legacy content resource row, planning-cost-only Intake repair, the retired task deadline and older-app storage payloads.
  - Risk/Migration: none; an old `scheduler.deadline` value is now kept as an unknown field instead of dropped.
