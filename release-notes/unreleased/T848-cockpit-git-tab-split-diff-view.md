---
task: T848
pr: pending
category: Changed
release_note_required: true
---
- T848 — Changed the Cockpit Git tab into a split changed-file browser with inline read-only working-tree diffs, so operators can inspect task git changes without bouncing into a separate editor diff tab.
  - Technical: reuses the existing native git diff loading path and guards selections to matched task git roots.
  - Risk/Migration: none.
