---
task: T1190
pr: pending
category: Fixed
release_note_required: true
---

- T1190 — Terminal verification respects recorded task-scoped operator smoke omissions and complete safety prohibitions without inventing a smoke pass.
  - Technical: Shared close/readiness checks retain the omission reason from canonical task authority; actual failed checks, validation, smoke, consent and merge gates remain binding.
  - Risk/Migration: Installed behavior requires a compatible Pivan update; no task-history rewrite or in-place runtime patch.
