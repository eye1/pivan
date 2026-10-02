---
task: T1114
pr: pending
category: Changed
release_note_required: true
---

- T1114 — New AI Session now remembers the last existing epic across app restarts in the same workspace, shared by Create task and Epic assistant. Changing workspace clears that choice permanently, even if the dialog is closed; returning to the original workspace starts with None.
  - Risk/Migration: Existing runtime-only choices are not migrated. Active navigation, New epic and intake drafts are not restored.
