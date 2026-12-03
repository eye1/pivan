---
task: T1939
category: Changed
release_note_required: true
---

- T1939 — Workspace task scratch now uses `scratch.noindex/` so Spotlight skips logs and other temporary files.
  - Risk/Migration: Updates do not move existing workspace scratch automatically.
