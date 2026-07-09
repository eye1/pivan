---
task: T533
pr: pending
category: Fixed
release_note_required: true
---
- T533 — Resolved the selected-workspace scaffold drift warning by aligning the bundled Pivan workspace scaffold with the current harness baseline while preserving real drift detection.
  - Technical: The scaffold drift audit now scans only template-owned roots, avoiding broad workspace traversal when validating selected workspaces.
  - Risk/Migration: none.
