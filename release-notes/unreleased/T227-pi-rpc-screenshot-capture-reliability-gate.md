---
task: T227
pr: pending
category: Fixed
release_note_required: true
---
- T227 — Made task-smoke screenshot capture available from normal production RepoHub GUI by exposing a narrow app-owned capture endpoint by default, so visual Pi RPC/Kanban tasks no longer depend on launching a second smoke-bridge instance.
  - Technical: `scripts/capture_app_window.sh` now talks to the production capture endpoint directly, reports hard diagnostics when the endpoint is unavailable, and rejects non-PNG/wrong-owner capture results instead of falling back to terminal-owned screenshot capture.
  - Risk/Migration: production still requires Screen Recording permission for the stable signed RepoHub GUI app; full production UI-driving bridge commands remain opt-in. `launch-prod.sh` now starts the binary inside the stable `.app` directly so normal task flow inherits the capture endpoint environment.
  - Docs/scripts: replaced machine-specific workspace examples/defaults with placeholder/env-var-based paths and harness-root inference so setup and smoke commands are portable across operator machines.
