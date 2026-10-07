---
task: T1229
pr: pending
category: Changed
release_note_required: true
---

- T1229 — Task completion records the operator or authorized session's judgment rather than certifying evidence. Failed tests, open PRs, worker outcomes and pending obligations remain visible and independent.
  - Technical: Removes prose/report completion vetoes and aligns packaged close/task/git guidance; preserves identity, writer concurrency, native settlement, independent continuation authority and resource fences. Partial finalizer tails report persisted completion separately.
  - Risk/Migration: Use matching app/runtime and S1 guidance. No historical report migration or installation is automatic; review existing completion state before rolling back to readers that recertify it.
