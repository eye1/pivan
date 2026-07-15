---
task: T575
pr: pending
category: Fixed
release_note_required: true
---
- T575 — Fixed guided Create Cockpit artifacts remaining on their initial stubs after Checklist, Trace, Friction, or Plan updates.
  - Technical: Pi edit/write completion refreshes the exact originating session, with a bounded watcher fallback for path-matched guided Create sessions.
  - Risk/Migration: none.
