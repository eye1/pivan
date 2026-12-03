---
task: T0243
category: Internal
release_note_required: true
---

- T0243 — Disposable dev smoke can finish a scenario that deliberately quits the app: `stop --expect-exit` reports a clean exit after readiness as a successful stop instead of a failed launch.
  - Risk/Migration: none; without the flag, any exit after readiness still fails, and receipts now also record `launchExitCode` and `exitPhase`.
