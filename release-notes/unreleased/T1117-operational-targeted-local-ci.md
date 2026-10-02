---
task: T1117
pr: pending
category: Changed
release_note_required: true
---

- T1117 — Reviewed narrow changes can run fresh targeted final checks after main synchronization while hosted Linux owns the complete domain suites; unsupported impact still requires stronger local validation.
  - Technical: Explicit source/test and adjacent-consumer enrollment, saved pre-sync impact basis, exact-head evidence and independent smoke preserve delivery gates. Local portable pytest stops on first failure; `--diagnostic-all` retains complete failure collection. No tests or hosted coverage were removed.
  - Risk/Migration: Initial enrollment is deliberately limited; installed evidence/delivery adoption requires a compatible normal update. No live-task migration or installation is performed.
