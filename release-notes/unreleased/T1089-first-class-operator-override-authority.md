---
task: T1089
pr: pending
category: Changed
release_note_required: true
---

- T1089 — Pivan helpers now share first-class operator override records for scoped local-validation, hosted-CI and same-worker continuation gates, so valid operator-approved exceptions proceed truthfully without relabeling failed checks as passed.
  - Technical: Adds a versioned override catalog/schema, Python helper validation, terminal/local-validation/continuation consumers and runbook guidance for invalid versus impossible override refusals.
  - Risk/Migration: Existing tasks without override records keep current behavior; source delivery requires later app/runtime adoption before installed sessions can use new records.
