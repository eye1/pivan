---
task: T1933
category: Added
release_note_required: true
---

- T1933 — About's Build section shows how long the Pivan app process has been running, beside Commit and UI reloads, ticking while About is open.
  - Technical: `processUptimeMs` on the About payload is wall-clock time since native configure (counts system sleep); the frontend ticks locally once per second with no extra native calls.
  - Risk/Migration: none.
