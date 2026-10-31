---
task: T1472
pr: pending
category: Removed
release_note_required: true
---

- T1472 — Memory usage alone no longer automatically resets the UI, whether sessions are idle or busy and whether the memory indicator is visible or hidden.
  - Technical: Removes threshold-reset coordination and its exclusive native admission, safety and development-injection plumbing. Genuine document-loss recovery, normal session close, memory history and reload diagnostics remain.
  - Risk/Migration: No data migration. This removes containment, not a certified leak cure; already running installed builds are unchanged until separately updated.
