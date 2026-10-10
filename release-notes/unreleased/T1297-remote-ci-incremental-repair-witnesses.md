---
task: T1297
pr: pending
category: Fixed
release_note_required: true
---

- T1297 — Remote CI can reconcile complementary incremental repair jobs when exact provider order, revision inclusion and unchanged inputs prove coverage, without hiding genuine failures.
  - Technical: Preserve actual intermediate jobs in existing history so observation, restart and equivalent registration agree; incomplete inputs, changed shared configuration and ambiguous retries remain explicit refusals.
  - Risk/Migration: Source-only fix; compatible release/install is separate. The four captured incidents remain unresolved because their frozen evidence does not establish eligible replacement coverage.
