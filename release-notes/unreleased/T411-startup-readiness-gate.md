---
task: T411
pr: pending
category: Changed
release_note_required: true
---

- T411 — RepoHub now holds startup on the setup/readiness surface until strict operator-environment checks pass or the operator explicitly continues anyway for the current launch.
  - Startup blockers now include workspace validity, Git/GitHub readiness, Pi CLI/RPC/model readiness, and harness validation, while Python 3, Node.js, and npm are visible warning-only checks.
  - Failed checks remain visible and retryable after continue-anyway instead of being marked healthy.
  - Risk/Migration: partially configured operator environments may require the explicit continue-anyway action until strict readiness checks pass.
