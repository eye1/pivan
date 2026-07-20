---
task: T637
pr: pending
category: Changed
release_note_required: true
---
- T637 — Removed Pivan task-version routing so the GUI and bundled harness read task artifacts directly from each task folder.
  - Technical: Task scanning, Cockpit/Kanban artifact loading, task creation/progress/finalization helpers, and validation now use root `checklist.md`, `plan.md`, `trace.md`, and optional `kanban.json`/`friction.md` paths.
  - Risk/Migration: Existing workspace task folders must be migrated once so obsolete `vN/` state folders are archived or removed before using the new runtime.
