---
task: T2487
category: Fixed
release_note_required: true
---

- T2487 — Storage estimates keep up on busy days. Scheduler treats ordinary waiting as Success and reports persistent problems with the full affected-folder count.
  - Risk/Migration: Storage estimates rebuild once after the update; no files are removed.
