---
task: T1247
pr: pending
category: Added
release_note_required: true
---

- T1247 — Inspect recurring background jobs from the new read-only Scheduler toolbar dialog: actual cadence, active scope, current run and latest execution health since launch.
  - Technical: Bounded native/frontend memory observations distinguish execution failures from observed CI verdicts; no durable history or job controls are added.
  - Risk/Migration: No settings/schema migration. Opening the dialog does not run jobs or change scheduling, sync, cleanup, merge or worker authority. A compatible rebuilt/released app is required; source delivery does not update an installed app.
