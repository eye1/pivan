---
task: T1994
category: Internal
release_note_required: true
---

- T1994 — CI targets no longer need evidence links in repository catalogs. Keep measurements in the tasks that produced them.
  - Risk/Migration: Remove `evidence` from each `ciTargets` entry when upgrading. The new runtime refuses catalogs that still contain it.
