---
task: T2639
category: Fixed
release_note_required: true
---

- T2639 — Sending a stop signal directly to a managed Python command no longer leaves Python running and holding locks behind its launcher.
- T2639 — Storage deletes briefly wait for the previous change or scan to release the root instead of immediately reporting it busy.
