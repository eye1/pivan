---
task: T1397
pr: pending
category: Fixed
release_note_required: true
---

- T1397 — Automatic cleanup can reconcile proven orphan worktree registrations so independently eligible old origin feature branches are no longer permanently blocked by missing checkouts. Scheduler wording now distinguishes worktree, scratch and origin cleanup and explains that local branch refs are preserved.
  - Technical: Registration-only effects use exact ownership/topology proofs, an atomic target reservation and durable partial-effect recovery; origin deletion retains its independent age, delivery, protection and expected-SHA checks.
  - Risk/Migration: No historical ownership adoption or local-ref deletion. A matching app/harness update is required for installed adoption; source-only smoke is not an install.
