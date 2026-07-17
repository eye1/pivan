---
task: T621
pr: pending
category: Fixed
release_note_required: true
---
- T621 — Synced the app-maintained workspace scaffold with the current Pivan workspace templates so startup template-drift diagnostics no longer warn about the current `rh-epic` skill or root `.gitignore`.
  - Technical: updates only the two reported scaffold-owned files; warning-only drift detection remains unchanged.
  - Risk/Migration: none.
