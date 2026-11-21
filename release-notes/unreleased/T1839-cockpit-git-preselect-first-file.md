---
task: T1839
pr: pending
category: Changed
release_note_required: true
---

- T1839 — Opening Cockpit Git now shows the first listed file and its comparison straight away, instead of asking you to pick one. A file you already chose is never replaced.
  - Technical: a visible Git panel with no selection dispatches a reducer-guarded default for the first displayed row (expanded roots, Uncommitted then Committed); it reads only that row and does not move focus or Reveal.
  - Risk/Migration: none; frontend-only, no stored format or native command change.
