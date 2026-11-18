---
task: T1793
pr: pending
category: Fixed
release_note_required: true
---

- T1793 — Kanban and Cockpit task Details now show each same-repository allocation accurately: every branch keeps its own base and PR evidence, Task resources lists one primary clone plus each matching worktree with its branch instead of reporting conflicting records, and Workspace context reports allocation coverage without claiming a single root or an all-clean state from a partial observation. Cockpit Git labels a missing same-repository checkout as an incomplete allocation.
  - Technical: Allocation identity is derived from repository name and literal feature branch for presentation only; no task metadata changes.
  - Risk/Migration: none. Missing, ambiguous or conflicting checkouts remain unavailable rather than borrowing a sibling allocation; single-allocation and multiple-repository views are unchanged.
