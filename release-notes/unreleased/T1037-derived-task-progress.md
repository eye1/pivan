---
task: T1037
pr: pending
category: Changed
release_note_required: true
---

- T1037 — Task percentages now follow completed checklist phase leaves instead of manually maintained Progress fields. `[-]` cancels an individual item without cancelling its children; Done shows 100% and Cancelled 0%, while raw completion counters stay truthful.
  - Technical: GUI summaries, structured checklists and harness verification/index generation share derived counting rules. Creation, sync and finalization no longer require or write percentage metadata; computed 100% does not authorize task closure.
  - Risk/Migration: Legacy fields remain readable but are ignored. Obtain explicit installation approval and verify compatible installed app/helpers before removing live metadata. The bounded preview/apply migration preserves narrative history and refuses stale inventories/active writers; source delivery alone does not complete workspace migration.
