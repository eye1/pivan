---
task: T1728
pr: pending
category: Changed
release_note_required: true
---

- T1728 — Indicators now offers a focused wrench on each of its five list widgets instead of one global Cockpit action. Analysis receives the complete eligible list and known raw-session pointers/read contributions, without taking over the source task.
  - Technical: Existing display thresholds and Friction entry proposals are unchanged; missing legacy pointers remain explicit.
  - Risk/Migration: No session rewrite or installed-app change; available after the updated app is installed.
