---
task: T1093
pr: pending
category: Fixed
release_note_required: true
---

- T1093 — Added a fail-closed delivered-source recovery helper so already-merged Pivan tasks can settle stale failed local/CI gates without manual JSON edits or bypassing current safety checks.
  - Technical: Archives stale scheduler/remote-CI/repository projections, records append-only delivered-source evidence, and routes normal terminal verifier/finalizer close eligibility.
  - Risk/Migration: Existing installed sessions need the updated helper/runtime before using this settlement path; current failed checks, open PRs, guardrails and human gates still refuse.
