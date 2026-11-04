---
task: T1561
pr: pending
category: Fixed
release_note_required: true
---

- T1561 — Restore the six-hour Disposable scratch contract after canonical task closure, including failed smoke runs and genuinely registered historical recovery markers. Necessary failure/reproduction evidence remains deliberately selected into seven-day evidence storage; original failures stay truthful.
  - Technical: Retire whole-allocation preserve writers with explicit no-write refusal; keep strict allocation proof, warning-first close diagnostics, physical storage display and independent manual-removal guards.
  - Risk/Migration: Requires separately authorized matching app/runtime, producer and packaged-guidance adoption. Old preserve callers now fail explicitly; old readers may still strand historical allocations. After adoption, overdue genuine allocations use their original Closed at and may expire at the next ordinary scheduler opportunity. Preserve necessary evidence beforehand; rollback cannot restore deleted data. No installation, marker clearing, historical migration or live cleanup is performed by this source change.
