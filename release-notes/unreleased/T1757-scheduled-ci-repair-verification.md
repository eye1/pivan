---
task: T1757
pr: pending
category: Changed
release_note_required: true
---

- T1757 — Generated scheduled-workflow Repair packets now explicitly authorize, and require, a bounded post-fix verification: after the correction reaches the affected branch, the repair worker may start one fresh run of the same workflow on that branch and must confirm relevant successful coverage and that the affected warning clears. Replaying the original failing run, green PR CI or another workflow does not count, and no other rerun, cancellation or gate bypass is granted.
  - Technical: `RepairPacket.expand` emits the conditional rule into plan, checklist and spec, replacing the blanket no-rerun prose for scheduled provenance; monitoring docs updated to match. Non-scheduled packets keep their path.
  - Risk/Migration: prospective only; existing repair tasks are not rewritten.
