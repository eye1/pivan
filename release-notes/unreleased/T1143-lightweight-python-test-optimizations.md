---
task: T1143
pr: pending
category: Internal
release_note_required: true
---

- T1143 — Python publication-race tests avoid starting a Python wrapper for unrelated real Git commands, retaining all existing safety scenarios.
  - Technical: Same-host serial measurements reduced the selected 10-case/31-subtest family from about 51 seconds to 38 seconds; complete portable-suite wall-time gains were modest and variable. Added forwarding, failure, crash, interruption and isolated-cleanup regressions. No worker, test-tier or runtime changes.
  - Risk/Migration: Source test fixtures only; no installed-runtime update, release or installation is required for this change.
