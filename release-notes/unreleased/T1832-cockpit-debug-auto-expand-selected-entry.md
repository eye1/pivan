---
task: T1832
pr: pending
category: Changed
release_note_required: true
---

- T1832 — Cockpit Debug now opens the full content of the selected entry automatically, so you no longer click “Expand original” for messages or for a tool's Input and Result.
  - Technical: the active Debug selection starts the existing guarded saved-original read for that entry only; failures show an error with an explicit Retry original action, and leaving the entry or Debug releases it as before. Session's own expand control is unchanged.
  - Risk/Migration: none.
