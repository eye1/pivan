---
task: T0991
pr: pending
category: Fixed
release_note_required: true
---

- T0991 — Closed or switched session subscriptions no longer let late Git-sync results clear or replace current workspace diagnostics.
  - Technical: Session event routing, streaming and reconciliation now have a framework-independent workflow with explicit clock, fact and effect contracts. Disposal also prevents new receipt follow-up work; connected state tests and resolved dependency checks protect existing event ordering and navigation.
  - Risk/Migration: No data migration, native protocol change or provider behavior change. Native work already in flight is not cancelled.
