---
task: T1938
category: Changed
release_note_required: true
---

- T1938 — Pivan holds about half as many open file handles on large workspaces and stops filling its Git operation journal with test-fixture repositories, while task, board, open tab and Git views still refresh automatically.
  - Technical: Done and Cancelled task folders register only the folder, `checklist.md`, `kanban.json` and `.lock`; open tabs and loaded Cockpit artifacts in those folders stay individually watched. The managed Git recorder skips repositories resolved outside the workspace, repositories and worktrees roots.
  - Risk/Migration: an in-place edit to another file in a closed task with no open tab or Cockpit view shows on the next board refresh (focus, any summary change) instead of immediately.
