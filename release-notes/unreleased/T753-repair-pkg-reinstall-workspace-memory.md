---
task: T753
pr: pending
category: Fixed
release_note_required: true
---
- T753 — Pivan now recovers a valid remembered workspace from the legacy RepoHub app-support path during package reinstall/update startup, so operators are not asked to select the same workspace again after moving to `Install Pivan.pkg`.
  - Technical: backfills only the selected-workspace `workspace.json` into the current Pivan app-support directory after marker-validating the legacy workspace root.
  - Risk/Migration: malformed/current Pivan state and stale legacy paths still route to setup instead of silently choosing a workspace.
