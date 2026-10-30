---
task: T1465
pr: pending
category: Fixed
release_note_required: true
---

- T1465 — Retire historical CI alarms after later applicable CI succeeds, even when workflow jobs have changed names or composition.
  - Technical: Ordinary observation and retained readers share outcome-based recovery, retaining original failures/cancellations and unrelated alarms. Repository, workflow, revision/PR, provider order and attempt safeguards remain; independent delivery gates are unchanged.
  - Risk/Migration: Requires a compatible release/install and ordinary observation. Source delivery does not reset live incidents or certify historical job coverage.
