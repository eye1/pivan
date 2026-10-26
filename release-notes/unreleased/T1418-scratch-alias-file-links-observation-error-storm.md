---
task: T1418
pr: pending
category: Fixed
release_note_required: true
---

- T1418 — Source-worktree file links remain openable without repeated file-observation errors freezing the workspace.
  - Technical: Keep supported alias previews outside live scratch observation; report genuine rejected scopes once per unchanged episode and ignore obsolete failures.
  - Risk/Migration: No new watch or write permissions; no migration. Re-select the workspace to recover stopped observation.
