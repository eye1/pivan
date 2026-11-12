---
task: T1714
pr: pending
category: Fixed
release_note_required: true
---

- T1714 — Renamed Epic assistants retain their position above task sessions after Resume, with known session types preserved independently of their names.
  - Risk/Migration: Older epic-only records still group sessions without guessing their type. New display metadata is unavailable to older apps; no history rewrite or execution permission is restored.
