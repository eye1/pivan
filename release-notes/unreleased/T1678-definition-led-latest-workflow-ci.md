---
task: T1678
pr: pending
category: Changed
release_note_required: true
---

- T1678 — Remote CI now reports each active workflow's latest non-PR execution on each protected branch, rather than auditing historical failures, current-HEAD inclusion or job coverage. Newer triggers replace older results; workflows with no execution are omitted.
  - Technical: Reuses bounded 30-minute definition metadata across helper processes, keeps the 180-second cadence, and removes normal ancestry/job/external-check audits and automatic delivered-revision certification. Pending finite results show Unassessed; stored history/frozen results and independent fresh merge/Repair/hosted safety remain intact.
  - Risk/Migration: Latest-run selection uses operator-accepted empirical newest-first API ordering, not a documented GitHub ordering guarantee. Matching app/helper adoption is required; source delivery does not install or rewrite historical evidence.
