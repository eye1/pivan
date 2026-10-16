---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Keep diagnostic action logs complete when superseded or no-op workspace refreshes return no summary.
  - Technical: Null and absent workspace payloads use the existing bounded summary defaults instead of throwing during serialization; the current workspace remains unchanged.
  - Risk/Migration: none; logging activation and privacy boundaries are unchanged.
