---
task: T2517
category: Changed
release_note_required: true
---

- T2517 — Cockpit shows the brief explicitly linked to each epic assistant. It updates no matter how the file is edited and stays linked across Resume, reload, fork and clone.
  - Migration: After updating Pivan, run `pivan-harness session-brief <path>` from each assistant whose existing brief should appear. Older app versions cannot restore epic grouping or type for sessions saved with a brief link.
