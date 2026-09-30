---
task: T1088
pr: pending
category: Changed
release_note_required: true
---

- T1088 — Local validation now preserves managed Python/Git selection for native ordinary checks and reports operator-approved deterministic validation-environment exceptions distinctly from passing final CI.
  - Technical: Added schema-validated scoped exception records that cite failed final evidence, explicit approval and focused/tool-selection proof.
  - Risk/Migration: Existing failed local validation is still blocking unless the new explicit exception record validates for the requested scope.
