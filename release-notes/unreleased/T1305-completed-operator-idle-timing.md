---
task: T1305
pr: pending
category: Fixed
release_note_required: true
---

- T1305 — Session Idle now counts only completed operator waits between runs or answered questions, excluding the initial connection delay and unfinished final waits.
  - Technical: Other timing categories, session status and duration formatting are unchanged; the Idle tooltip explains its current-connection coverage.
  - Risk/Migration: none; transient timing resets on reconnect as before.
