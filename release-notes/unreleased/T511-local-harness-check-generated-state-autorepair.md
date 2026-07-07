---
task: T511
pr: pending
category: Fixed
release_note_required: true
---
- T511 — Local Harness Check now runs generated summary auto-repair before reporting generated-state drift as failed, while preserving the repair-session path for non-trivial failures.
  - Technical: uses the existing `validate-harness.sh --repair-generated-progress` mode before the script-test check.
  - Risk/Migration: local checks may update generated summary files in the selected workspace; non-generated failures still surface as failed Check diagnostics.
