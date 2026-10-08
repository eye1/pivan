---
task: T1255
pr: pending
category: Fixed
release_note_required: true
---

- T1255 — Remote CI can retire proved historical delivery obligations without inheriting unrelated later main failures, while preserving genuine failures and concrete missing-proof diagnostics.
  - Technical: Captured incident replay covers historical run lookup, immutable enrollment, creation order and proof-backed skipped matrix applicability; raw job/history facts remain unchanged.
  - Risk/Migration: Source delivery only. Compatible installation and live observation require separate authorization; unsupported proof stays active.
