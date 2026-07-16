---
task: T589
pr: pending
category: Fixed
release_note_required: true
---
- T589 — Stopped stale Pi readiness probes from hard-blocking startup when normal Pi sessions may still be usable.
  - Technical: Bounded setup commands now close stdin, drain child output while polling, allow a longer Pi version timeout, and keep RPC model probes from blocking on stderr; startup readiness still blocks no-model/auth setup while surfacing duplicate Pi CLI, standalone RPC probe, and default-model mismatch failures as warnings.
  - Risk/Migration: none.
