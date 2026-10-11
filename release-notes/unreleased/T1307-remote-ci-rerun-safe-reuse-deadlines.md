---
task: T1307
pr: pending
category: Fixed
release_note_required: true
---

- T1307 — Reduce repeated Remote CI detail reads and bound slow observation without hiding retained failures.
  - Technical: Fresh provider run/attempt/version identity permits disposable terminal-job reuse across sweeps; remaining-time provider budgets preserve partial evidence and rotate later sweeps toward deferred tasks. Merge checks remain fresh.
  - Risk/Migration: Compatible app/runtime update required; no installation or live incident reconciliation included.
