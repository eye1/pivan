---
task: T135
pr: pending
category: Changed
release_note_required: true
---

- T135 — Hardened Kanban task-run prompts so repo-changing sessions make PR-open Review/PR state and durable QA/smoke routing explicit before terminal handoff.
  - Technical: Prompt guidance now calls out the existing transition helper, required PR metadata updates, and the no-noise QA rule for instantaneous local validation.
  - Risk/Migration: none.
