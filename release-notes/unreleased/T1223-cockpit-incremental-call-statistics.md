---
task: T1223
pr: pending
category: Added
release_note_required: true
---

- T1223 — Cockpit Indicators now shows numbers-only session call statistics: observed calls, retries, failures, first-output waits, model-response time and effective output tok/s with explicit measurement coverage.
  - Technical: Incremental native totals retain the latest 200 numeric attempt records and restore bounded local summaries for the same saved session, without scanning or rewriting transcripts.
  - Risk/Migration: Old sessions have no historical timing backfill; missing or unavailable measurements remain explicit. Existing live Session indicators are unchanged.
