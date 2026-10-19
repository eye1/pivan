---
task: T1370
pr: pending
category: Fixed
release_note_required: true
---

- T1370 — Restore bounded progress for automatic origin feature-branch cleanup in large task catalogs, without changing deletion eligibility or local refs.
  - Technical: Branch time excludes sibling resource work; fresh effects follow plans immediately, absent refs share a bounded planning inventory, and rotation remains fair under exhausted budgets.
  - Risk/Migration: Requires a matching packaged app/harness update; no live cleanup or installation is performed by source delivery.
