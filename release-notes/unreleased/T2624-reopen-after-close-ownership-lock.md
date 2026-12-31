---
task: T2624
category: Fixed
release_note_required: true
---

- T2624 — Reopening a session right after closing it is no longer refused as already running just because Pivan was starting another process at that moment.
  - A session still held by a live worker is refused after a wait of about 250 ms.
