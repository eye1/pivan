---
task: T1509
pr: pending
category: Added
release_note_required: true
---

- T1509 — Task General info now shows the actual guided planner model and clean provider/model labels for both planning and execution.
  - Technical: Original-publication model evidence is retained through retries, delayed receipts and later model switches; raw execution diagnostics remain intact.
  - Risk/Migration: No historical backfill. Missing or unavailable evidence shows Unknown; matching app/harness adoption is required.
