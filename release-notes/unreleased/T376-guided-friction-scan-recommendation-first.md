---
task: T376
pr: pending
category: Changed
release_note_required: true
---
- T376 — Guided friction-scan task creation now asks agents to rank actual scan findings before creating the highest-value follow-up task.
  - Technical: Scanner/tooling follow-ups are now explicitly conditional on evidence that scan tooling is the primary blocker.
  - Risk/Migration: none.
