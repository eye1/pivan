---
task: T0993
pr: pending
category: Fixed
release_note_required: true
---

- T0993 — Cancelling or closing Pi sign-in while its event listener is still registering no longer starts a late login or leaves that listener attached.
  - Technical: Session input, auth, transcript, questionnaire and hydration code now has feature-local ownership with independently tested workflows; existing draft, message and transport contracts remain unchanged.
  - Risk/Migration: No data migration. Already-admitted credential operations retain their existing behavior.
