---
task: T158
pr: pending
category: Changed
release_note_required: true
---
- T158 — New Pivan task stubs now include canonical `Created at` metadata, and checklist verification enforces valid creation timestamps for in-progress stub expansion.
  - Technical: `pivan-harness create-task-stub` emits an RFC3339 UTC timestamp beside `Created by`; historical finalized tasks without the field remain valid.
  - Risk/Migration: no backfill required for existing finalized tasks.
