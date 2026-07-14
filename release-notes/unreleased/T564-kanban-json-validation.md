---
task: T564
pr: pending
category: Removed
release_note_required: true
---

- T564 — Replaced `pivan-harness kanban-json-migrate` with the read-only `pivan-harness kanban-json-validate` command now that every supported workspace file uses Kanban schema v1.
  - Technical: Removes legacy conversion/write modes while preserving strict shape, lifecycle-profile, nested repository/PR, scheduler, guardrail, transition, and forward-compatible active HITL validation.
  - Risk/Migration: The unreleased beta migration alias is removed immediately; update local automation to call `pivan-harness kanban-json-validate` without `--write` or `--check`.
