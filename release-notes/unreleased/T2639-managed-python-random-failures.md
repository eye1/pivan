---
task: T2639
category: Fixed
release_note_required: true
---

- T2639 — Sending a stop signal directly to a managed Python command no longer leaves Python running and holding locks behind its launcher.
- T2639 — Deleting a file or folder in the file tree or source browser briefly waits for a running change or scan instead of immediately reporting that it is busy.
