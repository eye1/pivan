---
task: T1239
pr: pending
category: Added
release_note_required: true
---

- T1239 — Memory exports now include aggregate editor/review and indexed-diff text sizes plus listener and pending-response counts to help investigate renderer growth, without exposing contents or controlling sessions.
  - Technical: Bounded, explicit-export-only logical UTF-16 slot counts with truncation flags; shared-listener registrations and pending response/mutation-session counts. Available through the existing About and bridge memory export, with no Inspector or GC request.
  - Risk/Migration: Additive optional v2 diagnostics; older samples may lack ownership counters. These are ownership proxies, not physical bytes, a leak diagnosis or a claimed memory fix. Delivery does not install or restart the app.
