---
task: T304
pr: pending
category: Fixed
release_note_required: true
---
- T304 — RepoHub now remembers the selected km-repo-tasks workspace across launches, so a fresh install no longer keeps asking you to choose it or fails with "Could not resolve km-repo-tasks workspace root" after startup.
  - Technical: The validated selection is persisted to the app-support directory and hydrated by the backend workspace resolver after the `KM_REPO_TASKS_ROOT` override but before directory/exe/default discovery. The startup harness git cleanup is now gated on an existing workspace so it no longer fires (and errors) before a workspace is selected. App Settings gains a "Change workspace" action to reset the selection.
  - Risk/Migration: none. `KM_REPO_TASKS_ROOT` still works as an authoritative override.
