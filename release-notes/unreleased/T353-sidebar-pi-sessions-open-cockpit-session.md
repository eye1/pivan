---
task: T353
pr: pending
category: Fixed
release_note_required: true
---
- T353 — Sidebar Pi Sessions row clicks now open the corresponding Cockpit Session view for the clicked Pi session.
  - Technical: keeps passive Pi RPC/file-watcher events out of UI intent while routing explicit row clicks through the existing cockpit visibility, rail, and live-session actions.
  - Risk/Migration: none.
