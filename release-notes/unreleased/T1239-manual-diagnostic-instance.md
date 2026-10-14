---
task: T1239
pr: pending
category: Added
release_note_required: true
---

- T1239 — Allow an explicitly selected development diagnostic instance to run manual sessions without automatic workspace checks, CI polling, cleanup or queued-task reconciliation.
  - Technical: `VITE_PIVAN_MANUAL_DIAGNOSTIC=1` disables only those app-composed background lifetimes; ordinary development and production behavior are unchanged.
  - Risk/Migration: Shared workspace files are not isolated. Native Git auto-sync remains a separate setting; use a separate profile and explicit operator authority for live-workspace diagnostics.
