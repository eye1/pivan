---
task: T1475
pr: pending
category: Fixed
release_note_required: true
---

- T1475 — Scheduled worktree and scratch cleanup no longer mistakes an OS device-number change for replaced ownership. Complete legacy receipts and interrupted cleanup journals retain their original effect lineage, while real replacements, foreign targets and ambiguous evidence remain protected.
  - Risk/Migration: Requires a matching app/runtime update; source delivery does not install it. Historical receipts are not rewritten. Missing birth-time evidence retains resources for exact-target review; older scheduled readers cannot resume new tagged proofs.
