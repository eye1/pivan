---
task: T1889
pr: pending
category: Changed
release_note_required: true
---

- T1889 — Task Details (Kanban and Cockpit) now shows Evidence in its own section after Task files instead of inside General info, with each recorded note on its own row, so long evidence is easy to scan and no longer pushes more important details down.
  - Technical: display-only split on line breaks and `; `; stored `handoffEvidence`, the last-outcome fallback and evidence writers are unchanged.
  - Risk/Migration: none. A note that itself contains `; ` shows as two rows.
