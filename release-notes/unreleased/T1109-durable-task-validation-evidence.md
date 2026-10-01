---
task: T1109
pr: pending
category: Added
release_note_required: true
---

- T1109 — Added explicit source support for durable task validation evidence: ordinary shell reports and optional owned check execution can retain applicable results across legitimate worker replacement.
  - Technical: One Python assessment supplies per-repository final-validation/smoke results and UI provenance; diagnostic commands are not permanent mandatory checks, and smoke-only failures do not invalidate independent final evidence.
  - Risk/Migration: Reports remain worker declarations, not authenticated execution. Changed inputs, relevant failures and delivery/human gates remain binding. Legacy history is retained conservatively; no live-task migration, production-default adoption or installed-runtime upgrade is performed.
