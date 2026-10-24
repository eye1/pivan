---
task: T1413
pr: pending
category: Added
release_note_required: true
---

- T1413 — Artifact Drive backup failures and unavailable status now appear in an error-only toolbar indicator, even with Settings closed. Copyable details retain the failed attempt, partial-effect warning and previous verified success; healthy or inactive backups add no toolbar clutter.
  - Technical: One passive status lifetime serves Settings and the toolbar without scheduling uploads or probing Drive aliases in the background.
  - Risk/Migration: No backup configuration, native transfer or storage migration; app update required for adoption.
