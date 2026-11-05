---
task: T1611
pr: pending
category: Changed
release_note_required: true
---

- T1611 — Show peer session/activity timing charts together with metrics and the full-size context treemap in one wide summary row, using tighter spacing and tooltip-only donut percentages; count observed thinking as model wait in the original chart, and rename Idle to Operator wait. First/Avg first now include thinking until text or tool arguments begin; approximate output speed excludes thinking and waits on a matching observed basis.
  - Risk/Migration: Older unsplit timing remains partial/Unknown, and older combined response measurements do not supply corrected rates or first-output averages. Numeric snapshots remain compatible on read; no transcript backfill or billing change.
