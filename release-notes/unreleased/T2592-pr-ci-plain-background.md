---
task: T2592
category: Changed
release_note_required: true
---

- T2592 — Task details show each PR on one line (number, state and CI, with CI time expanding on the line). Change size, CI time and the PR list share one neutral frame, and the blue PR box is gone, in Kanban details and Cockpit.
  - Technical: PR rows drop the per-PR Change size and repository/branch; one shared `kanban-frame` rule replaces the blue `.kanban-pr-ci-evidence-list` box and matches the Sessions box.
  - Risk/Migration: none.
