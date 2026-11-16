---
task: T1765
pr: pending
category: Added
release_note_required: true
---

- T1765 — In Cockpit Git and Diff, ↑/↓ on a focused file row now selects the previous or next visible file and shows its diff, without changing the viewer's scroll.
  - Technical: focus-scoped keydown on the file lists; selection reuses the existing click callbacks, stops at the first/last row and ignores modified keys and row action buttons.
  - Risk/Migration: none.
