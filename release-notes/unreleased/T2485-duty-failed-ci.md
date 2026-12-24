---
task: T2485
category: Added
release_note_required: true
---

- T2485 — With **Duty** on, failed CI on a protected branch is picked up for you: one repair task is started, or Remote CI says why none is needed.
  - Technical: of the epics on Duty that list the repository, the one on longest handles the run. **Repair** still works on every failed run.
  - Risk/Migration: needs matching app and runtime versions.
