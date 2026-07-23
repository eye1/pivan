---
task: T694
pr: pending
category: Changed
release_note_required: true
---
- T694 — Made Kanban task prompts and terminal routing treat local CI/build as the default LLM gate, with hosted checks handed to runner-owned Review/PR state unless explicit hosted-CI policy opts in.
  - Technical: `task-pr` now derives task context from canonical PR backlink bodies and fails registration skips when task context is present.
  - Risk/Migration: pending hosted-check merges remain protected by GitHub branch protection and are not bypassed.
