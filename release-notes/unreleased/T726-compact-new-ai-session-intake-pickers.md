---
task: T726
pr: pending
category: Changed
release_note_required: true
---
- T726 — Compact New AI Session Task type and Epic pickers now keep their searchable choices in a popover, restoring the Create task form's default-window visibility while preserving keyboard filtering and selection.
  - Technical: The shared filterable picker now renders a one-row combobox with a viewport-aware non-flow listbox and coordinates Escape/outside dismissal with the parent modal.
  - Risk/Migration: none.
