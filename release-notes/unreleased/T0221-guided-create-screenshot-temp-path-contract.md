---
task: T0221
pr: pending
category: Fixed
release_note_required: true
---

- T0221 — Guided Create screenshots now use canonical native temporary paths, avoiding safety-exception questions for ordinary macOS temporary-directory aliases while preserving strict symlink and copy-integrity safeguards.
  - Risk/Migration: Requires a matching app update; existing creator sessions and historical image paths are not migrated.
