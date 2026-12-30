---
task: T2605
category: Fixed
release_note_required: true
---

- T2605 — Duty starts the task you name in its chat, even when it is not on Duty's own list.
  - Technical: a failed start requested by a session now shows one notification naming the task, not two banners.
  - Risk/Migration: Duty still starts only tasks in its own epic that no epic assistant watches.
