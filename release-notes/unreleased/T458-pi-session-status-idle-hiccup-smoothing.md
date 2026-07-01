---
task: T458
pr: pending
category: Fixed
release_note_required: true
---
- T458 — Smoothed Pi session Running/Idle status so brief mid-response hiccups no longer make the Sidebar, Cockpit Pi Harness, or bottom status bar flash Idle before activity resumes.
  - Technical: Active-turn idle/done events now settle after a 5-second grace window that is cancelled by resumed Pi activity and bypassed by disconnect/error terminal paths.
  - Risk/Migration: none.
