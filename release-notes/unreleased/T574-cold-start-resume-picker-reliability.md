---
task: T574
pr: pending
category: Fixed
release_note_required: true
---
- T574 — Fixed the first **New Pi Session → Resume existing session** action so the existing-session picker opens reliably even when no Pi tabs are already open.
  - Technical: the session-list request now waits for the target session's response listener readiness instead of relying on cold listener-registration timing.
  - Risk/Migration: none.
