---
task: T513
pr: pending
category: Changed
release_note_required: true
---
- T513 — Replaced task-version Kanban run state with canonical `kanban.json` files.
  - Technical: GUI, workspace-scaffold, and harness helpers now read and write camelCase JSON metadata instead of markdown fields.
  - Risk/Migration: existing `epics/**/v*/kanban.md` files are migrated to `kanban.json`; converter warnings are retained in JSON metadata for fields outside the typed model.
