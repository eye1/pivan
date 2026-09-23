---
task: T0998
pr: pending
category: Fixed
release_note_required: true
---

- T0998 — Keep newer unsaved editor text intact when an earlier autosave finishes.
  - Technical: Isolate document operations, tabs and recents behind an editor feature API; reuse structured Markdown and static diff presentation without coupling document IO to Monaco.
  - Risk/Migration: No persistence migration or native write-order change. Workspace/Sources routing, read-only documents and tab/view restoration remain unchanged.
