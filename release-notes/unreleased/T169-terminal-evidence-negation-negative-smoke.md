---
task: T169
pr: pending
category: Fixed
release_note_required: true
---
- T169 — Terminal verification no longer mistakes explicit “No failed checks” statements or passing offline/failure-scenario smoke for active failures.
  - Technical: Bounded local assertions preserve independent failures and structured evidence; negated smoke success does not establish passing evidence. Existing PR, CI provenance, approval and close gates remain in force.
  - Risk/Migration: No task schema migration. Installed operators receive the fix through a later compatible Pivan installer update.
