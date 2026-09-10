---
task: T0908
pr: pending
category: Added
release_note_required: true
---

- T0908 — Keep shared free-form future ideas in each epic's `notes.md`, accessible from the epic row in the existing editor and included in operational Git sync. New epics start with empty notes; Epic assistants read them on demand without relaxing task authorization.
  - Risk/Migration: Existing workspaces are not automatically backfilled. Missing files remain harmless; a scoped missing-only backfill can add them without overwriting existing notes. Packaged creation and prompt defaults require a subsequent app/runtime update.
