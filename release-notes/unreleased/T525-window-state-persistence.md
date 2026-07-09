---
task: T525
pr: pending
category: Fixed
release_note_required: true
---
- T525 — Restored Pivan main-window size and position persistence across normal app relaunches.
  - Technical: pins the main Tauri window label and limits the window-state plugin to native placement state.
  - Risk/Migration: no RepoHub-era window-state migration; new Pivan launches remember placement going forward.
