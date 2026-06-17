---
task: T270
pr: pending
category: Added
release_note_required: true
---
- T270 — Added first-run wizard smoke coverage and bridge helpers so setup wizard states can be tested repeatably without mutating real workspaces or Pi global config.
  - Technical: adds a `set-input-value` dev-bridge command, a non-mutating `scripts/smoke_first_run_wizard.sh` helper, focused wizard/Pi readiness Vitest coverage, and dev-bridge smoke documentation.
  - Risk/Migration: none.
