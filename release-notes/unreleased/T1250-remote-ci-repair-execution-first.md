---
task: T1250
pr: pending
category: Changed
release_note_required: true
---

- T1250 — Explicit Remote CI Repair sessions now prioritize fixing and delivering bounded shared-CI repairs without a new ticket, with trace-only after-action reporting on the original task.
  - Technical: Delivery prefers verified repository-permitted, isolated non-force main updates; protected or unknown permission falls back to a normal feature PR. Existing review, validation, ownership and safety gates remain; notifications grant no repair authority.
  - Risk/Migration: Requires a compatible rebuilt/released app for new repair sessions. No installed app, running session or historical task is rewritten.
