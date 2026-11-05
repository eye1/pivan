---
task: T1602
pr: pending
category: Changed
release_note_required: true
---

- T1602 — Keep delivery in the foreground through bounded CI observation, checked merge and normal completion; post-merge main CI remains asynchronous.
  - Technical: Add observation-only `task-ci-wait`, inspect applicable failed jobs while sibling jobs run, and retain actionable failure evidence when later detail reads fail. Remove unattended merge producers, executor capabilities and background callers.
  - Risk/Migration: Historical v1/v2 merge controls remain readable but inert in the updated runtime. Previously issued external requests and old running participants may still finish; coordinated app/runtime/guidance adoption is separate. No automatic history migration, live revocation, installation or rollback is performed.
