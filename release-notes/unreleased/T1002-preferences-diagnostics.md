---
task: T1002
pr: pending
category: Internal
release_note_required: true
---

- T1002 — Keep Settings and About diagnostics behavior stable while making preference serialization, memory exports and safe reclaim easier to verify and maintain.
  - Technical: Separate pure projections and capability workflows from browser/native adapters; retain connected confirmation, persistence and disabled-instrumentation tests.
  - Risk/Migration: No preference migration, new telemetry or native command changes.
