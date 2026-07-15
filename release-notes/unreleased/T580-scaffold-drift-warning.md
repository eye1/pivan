---
task: T580
pr: pending
category: Fixed
release_note_required: true
---
- T580 — Updated the app-maintained workspace scaffold so current Pivan workspaces no longer show a stale Workspace template drift warning for canonical harness guidance or the retired optional pre-push hook.
  - Technical: `.agents` guidance remains drift-checked, while `.githooks/pre-push` is no longer treated as required template-owned workspace content.
  - Risk/Migration: none.
