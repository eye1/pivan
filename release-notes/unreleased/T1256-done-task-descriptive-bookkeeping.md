---
task: T1256
pr: pending
category: Fixed
release_note_required: true
---

- T1256 — Completed tasks can refresh descriptive next-action and evidence text without reopening or repeating completion.
  - Technical: Done/Complete bookkeeping preserves completion attribution, history, worker outcomes and independent controls; Cancelled and lifecycle movement remain excluded.
  - Risk/Migration: Requires a compatible harness runtime update; no historical task rewrite or automatic migration.
