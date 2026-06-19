---
task: T108
pr: pending
category: Changed
release_note_required: true
---

- T108 — Clarified Kanban dispatcher prompts around the unified run contract, selected HITL gates, and safe PR merge sequencing.
  - Technical: Treats ordinary checked PR merges separately from protected-branch bypass/direct-push gates and reminds agents to preserve E0006 approval policy.
  - Risk/Migration: none.
