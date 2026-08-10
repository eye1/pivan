---
task: T731
pr: pending
category: Fixed
release_note_required: true
---
- T731 — Prevented stale pending GitHub check snapshots from blocking terminal task close when matching task-linked remote CI history already recorded the merged feature run as successful.
  - Technical: Terminal verification now reconciles pending check run IDs against successful `remoteCi.runHistory` provenance while preserving failed-check, explicit hosted-CI, HITL, and open-PR gates.
  - Risk/Migration: normal operators receive the packaged harness fix in a future rebuilt/reinstalled Pivan app.
