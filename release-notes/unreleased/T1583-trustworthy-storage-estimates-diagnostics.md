---
task: T1583
pr: pending
category: Changed
release_note_required: true
---

- T1583 — Storage estimates now separate completed maintenance from coverage and persistence warnings, with compact Scheduler summaries, expandable diagnostics and accessible category help in Files.
  - Technical: Bounded cache failure-stage and root resource diagnostics clarify memory-only checkpoints and persistent coverage limits; original measurement ages, safe scan bounds and retries are preserved.
  - Risk/Migration: No cache-format migration or scan-budget change. Reuse is not remeasurement, allocated estimates are not reclaimable totals, and delivery does not install the new app.
