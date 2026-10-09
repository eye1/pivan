---
task: T0188
pr: pending
category: Fixed
release_note_required: true
---

- T0188 — Keep normal retained task ownership quiet in local Check and scoped or full-workspace validation, so unrelated concurrent tasks no longer produce misleading lock warnings.
  - Risk/Migration: none; ownership admission, malformed/unsafe lock diagnostics and terminal checks are unchanged. Existing ownership facts and historical warnings remain inspectable.
