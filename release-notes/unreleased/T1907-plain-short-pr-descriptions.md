---
task: T1907
category: Changed
release_note_required: true
---

- T1907 — Pivan-opened PRs now use a plain-outcome title ending in the task ID and a short body (What changed, an optional Watch out and one task line), with validation and smoke detail kept in task state.
  - Technical: `gh-git` owns the PR format; the Kanban dispatcher prompt points to it and ends the body with a one-line task reference instead of the three-line backlink block.
  - Risk/Migration: none; `task-pr` still reads an older `- Task folder:` line when `--task` is omitted.
