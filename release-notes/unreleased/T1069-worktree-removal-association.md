---
task: T1069
pr: pending
category: Fixed
release_note_required: true
---

- T1069 — Sources worktree removal no longer stops on incomplete task repository metadata that is provably unrelated to the selected checkout. Genuine ownership uncertainty identifies the blocking task and field for reconciliation and Recheck.
  - Technical: Manual receipt-backed and legacy checks share target-specific association rules and repeat catalog/alias checks immediately before removal. Automatic retention remains conservative.
  - Risk/Migration: No metadata migration or worktree adoption. Matching packaged app/helper delivery is required; source delivery does not update an installed app.
