---
task: T1801
pr: pending
category: Changed
release_note_required: true
---

- T1801 — Push CI no longer runs the portable launcher suite twice. The harness batches still execute all launcher cases, and isolated publication tests reuse their initial Git fixture layout.
  - Risk/Migration: none; the hosted worker budgets and validation coverage are unchanged.
