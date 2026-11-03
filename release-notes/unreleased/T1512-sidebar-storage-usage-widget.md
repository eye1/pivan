---
task: T1512
pr: pending
category: Added
release_note_required: true
---

- T1512 — Files now shows a shared, read-only six-category storage footer on both Workspace and Sources, with allocated-size estimates, observation times and incomplete/unavailable states.
  - Technical: One cancellable native scan observes configured checkouts and selected-workspace task, artifact and scratch data initially, then five minutes after completion. Verified disposable scratch is separated from evidence/default recovery without following aliases or running cleanup.
  - Risk/Migration: No data moves or cleanup. Allocated-block estimates are not APFS-exclusive or reclaimable space; matching app/runtime delivery is required.
