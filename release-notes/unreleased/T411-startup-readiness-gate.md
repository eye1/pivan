---
task: T411
pr: pending
category: Changed
release_note_required: true
---
- T411 — RepoHub now holds startup on the setup/readiness surface until strict operator-environment checks pass or the operator explicitly continues anyway for the current launch.
  - Startup blockers now include Git/GitHub readiness, Pi CLI/RPC/model readiness, harness validation, and stable app identity, while Python 3, Node.js, and npm are visible warning-only checks.
  - Failed checks remain visible and retryable after continue-anyway instead of being marked healthy.
  - Risk/Migration: development launches from an unstabilized app path may require the explicit continue-anyway action until the app identity check passes.
