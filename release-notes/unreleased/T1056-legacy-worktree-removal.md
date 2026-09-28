---
task: T1056
pr: pending
category: Fixed
release_note_required: true
---

- T1056 — Sources can remove safely verified legacy worktrees without an ownership receipt after explicit confirmation, instead of stopping at a missing-file error.
  - Technical: Manual removal requires unique canonical task/repository and physical Git proof; conflicting metadata and changed confirmations remain protected. Automatic retention still requires exclusive ownership receipts.
  - Risk/Migration: No adoption or migration; branches, task documents and scratch remain. Matching packaged app/helper delivery is required for installed users.
