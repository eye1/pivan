---
task: T1050
pr: pending
category: Fixed
release_note_required: true
---

- T1050 — Terminal verification now recognizes recorded compound safety prohibitions and bounded absence-of-failure statements without requiring truthful evidence to be rewritten.
  - Technical: Local word masking preserves adjacent failures and affirmative bypasses, including scheduler stop reasons. Passing evidence, structured failures and close gates remain independent.
  - Risk/Migration: Requires a compatible installer update; no task-history migration or new close authority.
