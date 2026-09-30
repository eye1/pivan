---
task: T1085
pr: pending
category: Fixed
release_note_required: true
---

- T1085 — Clarified rejected local Check warnings when task source setup is missing, including the setup command and evidence-not-recorded status.
  - Technical: Missing task-owned source aliases now surface as setup remediation instead of terse validation-like failures.
  - Risk/Migration: Source/runtime change only; existing installed sessions show the previous text until updated.
