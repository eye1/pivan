---
task: T563
pr: pending
category: Added
release_note_required: true
---

- T563 — Pivan now retains 30 days of local harness Check errors and same-session recoveries for later failure-pattern analysis without changing the Editor toolbar indicator.
  - Technical: writes production- and development-enabled schema-v1 JSONL under the selected workspace's ignored `.pivan-state-log/local-ci-history/` path, preserving repeated occurrences with bounded diagnostics and best-effort retention.
  - Risk/Migration: history remains local-only; no existing settings or toolbar interactions change.
