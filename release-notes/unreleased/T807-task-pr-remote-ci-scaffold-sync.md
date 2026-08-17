---
task: T807
pr: pending
category: Fixed
release_note_required: true
---
- T807 — Hardened the shared Pivan task PR helper so caller-relative task paths resolve before source-repo entry and successful PR creation is no longer reported as failed solely because a non-Kanban task cannot enroll in remote CI.
  - Technical: Preserves hard failures for invalid task inputs, failed PR creation, and skipped Kanban remote-CI registration.
  - Risk/Migration: Existing agents can keep using `pivan-harness task-pr`; normal operators receive the behavior after reinstalling or updating to a build that includes this helper/scaffold baseline.
