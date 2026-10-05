---
task: T1159
pr: pending
category: Changed
release_note_required: true
---

- T1159 — Task guidance now treats local and hosted CI as development bottlenecks and selects sufficient validation by change impact rather than automatically rerunning full suites after main synchronization.
  - Technical: Adds parallel-worktree, local/hosted coverage and suite-growth examples while retaining explicit full-profile, platform, smoke, failure and protection gates. Existing validation commands are unchanged.
  - Risk/Migration: Embedded prompt/scaffold adoption requires a later normal app update; no installation or release is performed by this task.
