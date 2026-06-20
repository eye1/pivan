---
task: T353
pr: pending
category: Fixed
release_note_required: true
---
- T353 — Sidebar Pi Sessions clicks now open the corresponding Cockpit Session view for the live or clicked Pi session instead of only switching the sidebar list.
  - Technical: keeps passive Pi RPC/file-watcher events out of UI intent while routing explicit sidebar and row clicks through the existing cockpit visibility, rail, and live-session actions.
  - Risk/Migration: none.
