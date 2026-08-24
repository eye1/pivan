---
task: T834
pr: pending
category: Fixed
release_note_required: true
---

- T834 — Made the Editor toolbar local harness Check failure tooltip and repair prompt surface failure-focused diagnostics instead of stopping at green/pass output prefixes.
  - Technical: Adds bounded local Check diagnostic excerpting shared by the toolbar view model and repair prompt.
  - Risk/Migration: no migration required.
