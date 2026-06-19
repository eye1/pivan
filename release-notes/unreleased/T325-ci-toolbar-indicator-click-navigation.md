---
task: T325
pr: 191
category: Fixed
release_note_required: true
---
- T325 — Fixed the compact harness/control CI toolbar indicator so active CI opens the current run, completed CI opens the repository Actions page, and unknown repositories stay visibly inert.
  - Technical: Derives the navigation target from the existing workspace CI monitor record without changing backend polling or stored CI state.
  - Risk/Migration: none.
