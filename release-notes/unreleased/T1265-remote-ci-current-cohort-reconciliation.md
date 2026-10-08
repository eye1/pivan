---
task: T1265
pr: pending
category: Fixed
release_note_required: true
---

- T1265 — Reconcile stranded Remote CI cancellations only when original and replacement applicability are proven, while preserving genuine failed jobs and raw history.
  - Technical: Actual-data coverage includes both sparse/full feature enrollments, pre-enumeration cancellations, and no-op restart/registration.
  - Risk/Migration: Source-only delivery; compatible release/install and live adoption verification remain separate authorized work.
