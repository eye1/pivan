---
task: T156
pr: pending
category: Fixed
release_note_required: true
---
- T156 — Local harness validation now reports terminal task-lock lifecycle cleanup as actionable warnings instead of failing unrelated checks.
  - Technical: Done task locks point to stale-lock removal, while Done evidence pending locks verify close-eligibility before suggesting terminal finalization; unsafe active or malformed locks still fail closed.
  - Risk/Migration: none.
