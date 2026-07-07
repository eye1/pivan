---
task: T509
pr: pending
category: Changed
release_note_required: true
---
- T509 — Pi readiness "Open docs" buttons now link to targeted pi.dev docs sections instead of the raw GitHub repo README.
  - Pi CLI and RPC checks open the Quick Start guide.
  - Models/auth checks open the Providers documentation.
  - Default model checks open the Settings documentation.
  - Technical: replaced the single shared `PI_DOCS_URL` constant with per-check constants (`PI_CLI_DOCS_URL`, `PI_PROVIDERS_DOCS_URL`, `PI_SETTINGS_DOCS_URL`) in `prerequisite_ops.rs`.
  - Risk/Migration: none.
