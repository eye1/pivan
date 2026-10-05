---
task: T1151
pr: pending
category: Changed
release_note_required: true
---

- T1151 — Task runs diagnose local validation and smoke failures before handing routine debugging back to the operator, and may make small necessary adjacent repairs when intended behavior and impact are clear.
  - Technical: Both dispatcher prompt paths and shared workflow/scaffold guidance distinguish useful diagnosis, transient retries and necessary repairs from delivery readiness. Failed evidence still blocks publication, merge and completion; saved human gates, no-touch exclusions and safety boundaries remain binding.
  - Risk/Migration: Selected-workspace guidance aligns separately. Packaged prompt/scaffold behavior requires a later normal app/runtime update; existing stopped tasks are not automatically resumed. No release, install or app restart is part of this change.
