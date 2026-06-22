---
task: T370
pr: pending
category: Changed
release_note_required: true
---

- T370 — Compacted the state architecture guide so agents can follow Redux/state guardrails with less mandatory reading while routing field-level details to source files.
  - Technical: documents current slice ownership including `ciMonitor`, preserves A13/A14/A14.2/A15 boundaries, and replaces stale high-churn inventories with source-of-truth routing.
  - Risk/Migration: none.
