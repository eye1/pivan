---
task: T1095
pr: pending
category: Fixed
release_note_required: true
---

- T1095 — Kanban tasks using schema v2 can now complete native acknowledgment and successor settlement after canonical Done/Complete finalization when the original run and session evidence still matches.
  - Technical: aligns Python helper and native completion gates with existing schema-v1/v2 finalization support while preserving run/session, Stop/Pause, lock and identity checks.
  - Risk/Migration: source merge does not recover historical sessions whose original completion authority or proof is already gone.
