---
task: T1480
pr: pending
category: Fixed
release_note_required: true
---

- T1480 — Delegated task creation now identifies malformed input JSON with a safe reason, line/column and serialization guidance, rather than suggesting an app upgrade for a formatting mistake.
  - Technical: Separate input, channel, publication and outcome diagnostics omit sensitive data and preserve exact-request recovery when publication may have occurred. Native records and result/exit contracts are unchanged.
  - Risk/Migration: Source delivery requires a separately authorized matching runtime update; no automatic request retry or installed-runtime change.
