---
task: T631
pr: pending
category: Changed
release_note_required: true
---
- T631 — Hardened Epic assistant startup guidance so bounded operational or read-only requests proceed without automatic task creation, while durable work asks before creating or using a task.
  - Technical: Adds prompt-template coverage for proceed, ask-before-task, explicit task, and discovered-follow-up paths.
  - Risk/Migration: none.
