---
task: T1062
pr: pending
category: Fixed
release_note_required: true
---

- T1062 — Kanban and Cockpit details explain recorded lanes separately from execution holds and action permissions. Missing PR evidence is contextual, and Integrate dispatcher restrictions no longer imply that a running worker must stop.
  - Technical: Original diagnostics and distinct safety/human gates remain visible; lane transitions and Start/Resume eligibility are unchanged.
  - Risk/Migration: No migration; available in a subsequent app update.
