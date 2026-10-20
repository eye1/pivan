---
task: T1374
pr: pending
category: Changed
release_note_required: true
---

- T1374 — Reduce frontend validation overhead by running reviewed browser-free tests without DOM setup and balancing measured work across the existing two CI test jobs.
  - Technical: Full local enrollment, default browser coverage for new tests, file isolation and selector-warning failures remain; no extra runners, workers or cached test results.
  - Risk/Migration: No product behavior or contributor command changes.
