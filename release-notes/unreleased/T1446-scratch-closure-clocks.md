---
task: T1446
pr: pending
category: Fixed
release_note_required: true
---

- T1446 — Scratch expires seven full days after actual task closure even when checklist and Kanban writes are committed separately, the board is later rerouted, or completion has no Kanban record.
  - Technical: Checklist-owned closure instant/identity, bounded committed lifecycle proof, distinct safe diagnostics and explicit evidence-backed legacy resolution preserve genuine reopen/reclose and exact-target safety.
  - Risk/Migration: Requires separately authorized compatible app/runtime adoption. No live historical backfill or cleanup is performed; missing/uncertain dates preserve scratch. Expired scratch is intentionally disposable and deletion cannot be undone by reverting this change.
