---
task: T1000
pr: pending
category: Fixed
release_note_required: true
---

- T1000 — Workspace setup keeps the newest reviewed destination when an older scaffold check finishes late, and no longer reports setup success after the wizard closes.
  - Technical: Onboarding policy and prepare/confirm workflows have feature-owned, independently tested boundaries; native validation and authentication authority are unchanged.
  - Risk/Migration: No data migration. Already-started native workspace operations continue normally.
