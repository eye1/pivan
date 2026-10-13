---
task: T1239
pr: pending
category: Added
release_note_required: true
---

- T1239 — Add an opt-in CLI mode for one inactive native heap snapshot archive without automatic allocation tracking.
  - Technical: Stream bounded export-envelope/header metadata for a separate private offline reference-query handoff; preserve existing heap validation limits, capture admission and default revoke/detach cleanup.
  - Risk/Migration: Native snapshots remain expensive and may outlive cancellation. Archive metadata is not full-graph, retained-owner, leak or background-memory-prevention certification. No automatic Inspector enable, production restart or workload is added.
