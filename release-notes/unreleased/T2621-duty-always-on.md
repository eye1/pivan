---
task: T2621
category: Removed
release_note_required: true
---

- T2621 — Duty is always on: the setting in App Settings → AI sessions and the "Duty (off)" choice are gone, and Create always offers Autostart implementation.
  - If Duty was off, it comes on now and picks up only work finished or failed from this moment. Existing Duty cut-offs are kept.
  - Each Mac runs its own Duty: two Macs, or two people, on one shared workspace can both handle the same finished task and create two repair tasks for one failed run.
