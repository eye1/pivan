---
task: T1400
pr: pending
category: Changed
release_note_required: true
---

- T1400 — New log previews refresh automatically while displayed. Switching surfaces, minimizing or hiding the window suspends reads; focus loss alone does not. Each open tab retains its manual Auto-refresh choice, and Refresh still reads once when Off.
  - Risk/Migration: No saved preference changes; closing and reopening a log starts a new On tab.
