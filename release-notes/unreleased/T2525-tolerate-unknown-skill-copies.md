---
task: T2525
category: Fixed
release_note_required: true
---

- T2525 — New sessions keep loading built-in skills when another stored copy is unfamiliar or damaged. Pivan leaves that copy untouched and lists it in `diagnostics/skill-cache.txt` under app support.
  - Risk/Migration: Earlier releases without this fix may still fail beside unfamiliar copies. Existing copies are not migrated.
