---
task: T1553
pr: pending
category: Fixed
release_note_required: true
---

- T1553 — Storage estimates now keep progressing and publish best-effort readings during ordinary file additions, deletions and writes instead of repeatedly invalidating coverage.
  - Technical: Bounded single-walk sampling preserves physical containment checks, canonical shared-allocation attribution and downward refreshes. Scheduler distinguishes completed estimates, observed churn and actual unsafe or unreadable coverage; older readings retain their original observation time.
  - Risk/Migration: Estimates sample different instants, so arrivals, removals and link transitions can over- or under-count current allocation. No retention, cleanup, scan cadence or installed-app changes.
