---
task: T2258
category: Fixed
release_note_required: true
---

- T2258 — Pivan skips malformed Git status records instead of crashing on unexpected characters. Valid filenames, including those with accented characters, still work as before.
