---
task: T266
pr: pending
category: Added
release_note_required: true
---
- T266 — Added a first-run workspace setup wizard so a newly installed RepoHub GUI can guide operators to select an existing `km-repo-tasks` checkout or review a safe clone command instead of showing only passive workspace-unavailable errors.
  - Technical: adds workspace validation/setup Tauri commands, runtime workspace selection, guarded clone planning/execution, frontend service wrappers, and a wizard overlay that appears only when no workspace summary is loaded.
  - Risk/Migration: existing valid workspace launches continue to open the normal app; `git clone` runs only from the explicit confirmation step showing remote, target path, and command.
