---
task: T1091
pr: pending
category: Changed
release_note_required: true
---

- T1091 — Kanban task-run prompts now explicitly reject manual hosted-CI polling loops such as repeated `gh pr view` or `gh pr checks` waits, while preserving one-shot check evidence and runner-owned merge-pending routing.
  - Technical: Adds prompt contract coverage for the concrete polling anti-pattern and retained safety gates.
  - Risk/Migration: none.
