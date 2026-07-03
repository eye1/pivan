---
task: T496
pr: 366
category: Fixed
release_note_required: true
---
- T496 — Kanban task-card Start now preallocates a deterministic Pi session file path anchored to the task epic before launching Pi, so Resume can rely on the recorded `Pi session path` instead of a best-effort session-name lookup.
  - Technical: Dispatcher-managed task sessions launch Pi with `--session <path>` and record that exact JSONL path in `kanban.md`.
  - Risk/Migration: Existing runs without a recorded `Pi session path` remain non-resumable until restarted or repaired.
