---
task: T1608
pr: pending
category: Fixed
release_note_required: true
---

- T1608 — Retire superseded main CI alarms after verified recovery even when workflow inputs have changed.
  - Technical: Zero-job cancellations use exact provider workflow/attempt identity and complete job evidence, without requiring recognized classifier bytes. Genuine failures remain unresolved until qualified success; original history and independent coverage gates are preserved.
  - Risk/Migration: No stored-history migration or automatic live incident repair; compatible runtime adoption remains separate.
