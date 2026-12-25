---
task: T2512
category: Changed
release_note_required: true
---

- T2512 — The original implementation session now stays open when a fresh one fixes review findings: AI Sessions shows both, the original marked **Earlier**, and only you close it.
  - Technical: A Start on a reopened task with a settled original takes over the task and its lock; Duty can no longer close implementation sessions.
  - Risk/Migration: More sessions stay open, using memory until you close them.
