---
task: T1390
pr: pending
category: Fixed
release_note_required: true
---

- T1390 — Reduce repeated local Remote CI scan overhead by reusing the validator implementation, while still freshly validating every task record and preserving CI observations and merge controls.
  - Technical: One process-local runtime-identity slot replaces redundant module execution; no task-data or validation-result cache is introduced.
  - Risk/Migration: No schema migration. A compatible release/install is required for the operator app to adopt this source change; provider latency and remaining scan costs are unchanged.
