---
task: T0961
pr: pending
category: Fixed
release_note_required: true
---

- T0961 — Task PR publication now creates follow-ups after merged predecessors, reuses current open PRs, and reports recognized non-enrolled remote CI as a warning rather than a failed PR operation.
  - Technical: Repository/head/base selection and exact created-URL lookup prevent stale PR registration. Unknown skips, explicit hosted-CI gates and real registration failures remain hard stops with authoritative PR recovery metadata.
  - Risk/Migration: Requires a subsequent packaged harness update for installed operators; this change does not enroll repositories, pass CI, or waive merge/close gates.
