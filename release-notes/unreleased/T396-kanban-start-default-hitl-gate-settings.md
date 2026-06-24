---
task: T396
pr: pending
category: Added
release_note_required: true
---
- T396 — Added restart-persistent App Settings defaults for Kanban Start HITL gate checkboxes.
  - App Settings now includes two Kanban section checkboxes: Default QA manual smoke confirmation gate and Default Review/PR approval before merge gate.
  - When both are off (the default), Kanban Start dialogs remain unchanged — no gates preselected, preserving autonomous end-to-end execution.
  - When a gate default is enabled, the Kanban Start dialog preselects that checkbox on every open while still allowing per-run override.
  - Risk/Migration: none. Existing installs default to both gates off.
