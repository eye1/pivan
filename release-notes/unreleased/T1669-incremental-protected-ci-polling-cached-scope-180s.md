---
task: T1669
pr: pending
category: Changed
release_note_required: true
---

- T1669 — Remote CI reuses bounded protected-scope metadata and unchanged verified run details, reducing repeated polling work. Observations now start at least three minutes apart rather than waiting a full interval after each run.
  - Technical: Monitoring metadata survives helper restarts for up to 30 minutes; fresh scoped discovery and independent finite-result, Repair and checked-merge proof remain separate. Requested refreshes coalesce through the existing scheduler.
  - Risk/Migration: External protection/configuration changes may wait for the next fair metadata refresh. Source delivery does not install this behavior or prove live-service latency improvements; no historical evidence is reset.
