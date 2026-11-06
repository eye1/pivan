---
task: T1642
pr: pending
category: Fixed
release_note_required: true
---

- T1642 — Align Output tok/s with the matching Model stream sample, counting non-thinking text and streamed tool arguments, including reliably observed cancelled or failed output.
  - Risk/Migration: Output is approximate observed delivery, not provider compute speed. Incompatible restored or partial coverage shows unavailable; saved measurements are unchanged.
