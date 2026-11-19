---
task: T0224
pr: pending
category: Changed
release_note_required: true
---

- T0224 — The dev-bridge smoke guide is now a short runbook that fits one read: launch, readiness, assertions, capture and evidence. Task-specific fixtures and diagnostics moved to six on-demand pages under `docs/dev-bridge/`, and `scripts/dev_bridge.sh help <command>` explains each bridge command without contacting an app.
  - Technical: `docs/dev-bridge.md` went from 106,990 to about 28,000 bytes, and a test in `tools/pivan-harness/tests/ci/test_contributor_docs.py` limits it to 30,000. `scripts/dev_bridge.sh help results` describes the response envelope, exit statuses and HTTP 409/504. Bridge commands, payloads and exit codes are unchanged.
  - Risk/Migration: links to sections that moved (memory and profiler diagnostics, the manual diagnostic instance, production launch, hidden-WebView diagnosis, rendering observation and the fixture recipes) now point to the pages under `docs/dev-bridge/`. Old links to those anchors in `docs/dev-bridge.md` open the top of the runbook, where the page list is.
