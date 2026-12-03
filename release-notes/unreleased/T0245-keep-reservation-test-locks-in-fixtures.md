---
task: T0245
category: Fixed
release_note_required: true
---

- T0245 — Harness tests keep task-ID reservation locks in their temporary workspaces, leaving the source checkout clean.
  - Risk/Migration: If older test runs left locks behind, do a one-time manual cleanup of confirmed test residue (`E9999-test-epic-*.lock`) under `scratch.noindex/task-id-reservation-locks/` in the source checkout. Do not remove active workspace locks.
