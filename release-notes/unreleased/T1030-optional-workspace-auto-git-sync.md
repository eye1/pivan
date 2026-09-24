---
task: T1030
pr: pending
category: Added
release_note_required: true
---

- T1030 — Choose automatic workspace Git sync in Settings, independently for each workspace and saved locally across restarts. Turning it off pauses Pivan's automatic commits, pulls and pushes without disabling status, diffs, manual Git or source workflows.
  - Technical: Queued and stale automatic requests are checked against the current workspace preference; already running Git operations finish safely. Development builds still require their separate sync opt-in.
  - Risk/Migration: Fresh installations and newly selected workspaces default Off. Upgrades preserve On for the valid previously selected workspace; explicit choices take precedence. Unreadable preferences fail closed. This does not change external hooks, agent-issued Git or missing-HEAD inspection errors.
