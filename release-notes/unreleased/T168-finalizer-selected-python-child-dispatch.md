---
task: T168
pr: pending
category: Fixed
release_note_required: true
---
- T168 — Task finalization keeps using Pivan's selected Python for checklist verification, terminal checks, remote-CI registration, and current/dependent progress sync, avoiding close failures caused by an older or broken ambient `python3`.
  - Technical: Python child dispatch uses the running interpreter without changing PATH, runtime discovery, close gates, or lock-retention behavior.
  - Risk/Migration: Installed users need a later compatible unified installer/reinstall containing this fix; source delivery alone does not update the installed runtime.
