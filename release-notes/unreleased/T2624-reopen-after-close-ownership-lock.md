---
task: T2624
category: Fixed
release_note_required: true
---

- T2624 — Reopening a session right after closing it is no longer refused as already running just because Pivan was starting another process at that moment.
  - Technical: native ownership admission waits up to 1 s for a lock copy held by a starting child; a lock a live worker holds is still refused.
  - Risk/Migration: none; a real refusal now appears about 1 s later.
