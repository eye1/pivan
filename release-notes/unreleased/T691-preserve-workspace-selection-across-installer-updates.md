---
task: T691
pr: pending
category: Fixed
release_note_required: true
---
- T691 — Preserved the remembered workspace selection across unified macOS installer updates, so a valid selected workspace is reused after reinstall/update instead of forcing startup setup to choose it again.
  - Technical: Resolves app-support state from the current macOS account when installer-adjacent launch environments expose the root home, while keeping invalid/stale workspace recovery and explicit reset behavior unchanged.
  - Risk/Migration: none.
