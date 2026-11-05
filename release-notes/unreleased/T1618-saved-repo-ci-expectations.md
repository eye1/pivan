---
task: T1618
pr: pending
category: Changed
release_note_required: true
---

- T1618 — Save repository CI expectations once in the reviewed epic catalog and refresh them only on operator request. Checked delivery can use explicit setup when GitHub configuration APIs are unavailable, including an explicitly declared repository with no hosted CI.
  - Technical: CI-enabled repositories still require fresh exact-head, current-attempt results from trusted producers at every merge. Setup discovery prints a candidate without writing or changing GitHub settings.
  - Risk/Migration: Add explicit CI yes/no setup to the selected epic repos.md through a reviewed task; missing or contradictory setup refuses. No-CI readiness is not a test pass. Existing protection, review, local validation and failure gates remain; source delivery requires separate compatible installed adoption.
