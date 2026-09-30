---
task: T1090
pr: pending
category: Changed
release_note_required: true
---

- T1090 — Recovery and continuation helper refusals now include state-specific next-step guidance for changed check definitions, local repair mismatches and same-worker continuation mismatches while preserving existing safety gates.
  - Risk/Migration: Source merge updates future packaged app/runtime behavior; already-running sessions keep their installed helper/native guidance until normal adoption.
