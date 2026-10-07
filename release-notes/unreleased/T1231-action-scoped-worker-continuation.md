---
task: T1231
pr: pending
category: Fixed
release_note_required: true
---

- T1231 — Explicit task Start and Resume can continue authorized debugging despite failed checks, blocked delivery or previous worker failures, without clearing those observations.
  - Technical: Preserve current controls and prior worker outcomes; recheck exact session linkage and Stop/Pause before continuation, and avoid overwriting concurrent metadata edits.
  - Risk/Migration: Requires matching app, helper and bundled guidance. Native worker exclusion and uncertain-launch claims remain authoritative; no historical task rewrite or automatic repair launch.
