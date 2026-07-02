---
task: T470
pr: pending
category: Added
release_note_required: true
---
- T470 — Added a Kanban Filters `My tasks` toggle that focuses the board on tasks locked by the selected workspace's current `git config user.name`.
  - Technical: The workspace summary now reports current-user resolution status so the UI can disable the filter instead of silently hiding cards when the git user is unavailable.
  - Risk/Migration: Existing Epic/Lane filter preferences migrate with `My tasks` defaulting off.
