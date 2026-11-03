---
task: T1529
pr: pending
category: Fixed
release_note_required: true
---

- T1529 — Files storage estimates now prioritize unmeasured and older categories within a 60-second traversal budget, distinguish unknown from empty data, and retain useful earlier readings after incomplete refreshes. Six comparable bars keep values readable outside their tracks, with concise quality labels and compact measurement help—no refresh timestamps or prose tooltips.
  - Technical: Preserves read-only scope, serialized five-minute completion-delayed refresh and traversal safeguards; reordered scans use conservative order-independent hard-link attribution.
  - Risk/Migration: No migration. Partial and mixed-age readings are not a current total or reclaimable-space promise.
