---
task: T1444
pr: pending
category: Fixed
release_note_required: true
---

- T1444 — Task close and authorized partial-close recovery now preserve concurrent remote-CI observations without losing the original completion judgment. Workspace checks warn about incomplete close state even after the task lock is gone.
  - Technical: Finalizer and observer commits share a short write boundary; already-Done recovery reports retained lifecycle acceptance and named remaining tails without replaying completed native publications or changing worker/provider outcomes.
  - Risk/Migration: Requires compatible finalizer and observer participants. Source delivery does not install the fix, reconcile historical tasks, grant merge/Start authority or delete resources.
