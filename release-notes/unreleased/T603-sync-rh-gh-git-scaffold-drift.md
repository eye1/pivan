---
task: T603
pr: pending
category: Fixed
release_note_required: true
---

- T603 — Synced the bundled workspace scaffold with the current `rh-gh-git` PR-helper guidance so startup/About readiness no longer reports stale template drift for canonical Pivan workspaces.
  - Technical: Updates only the scaffold copy; real workspace-template drift warnings remain enabled.
  - Risk/Migration: Existing installed builds continue to show the old warning until updated to a build containing this fix.
