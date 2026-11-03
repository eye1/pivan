---
task: T1524
pr: pending
category: Fixed
release_note_required: true
---

- T1524 — Scheduled scratch retention can dispose of owned read-only copied-package directories without relaxing ACL, immutable-file, identity or alias safeguards.
  - Technical: Only scheduled scratch opts into descriptor-bound owner-write preparation; manual cleanup, worktree residuals, hourly cadence and retention clocks are unchanged. Partial failures remain visible and do not block siblings.
  - Risk/Migration: Source delivery does not update the installed runtime or clean existing data. Matching-runtime adoption and exact-target recovery need separate authorization; undated legacy closures remain retained unless actual owner provenance can be resolved explicitly.
