---
task: T1458
pr: pending
category: Fixed
release_note_required: true
---

- T1458 — Scheduled cleanup avoids redundant Git topology probes while retaining fresh ownership and deletion-safety checks.
  - Technical: Combine compatible registration and repository fields within existing inspections; keep independent beginning/end observations and complete claimant, lifecycle and provider fences.
  - Risk/Migration: No retention-policy change or migration; source delivery does not update an installed app.
