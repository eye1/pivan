---
task: T0940
pr: pending
category: Fixed
release_note_required: true
---

- T0940 — Pi sessions now show assistant failures, including usage-limit and expired-token errors, in live activity and reopened history. Recoverable failures stay visible without prematurely stopping retries; final failures remain visible after settlement.
  - Technical: Preserve command, retry, extension and transport diagnostics across providers, with bounded credential-redacted display text and duplicate-boundary handling.
  - Risk/Migration: No credential changes or history migration; existing session files remain the source of truth.
