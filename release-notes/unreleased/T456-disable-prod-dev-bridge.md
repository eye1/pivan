---
task: T456
pr: pending
category: Changed
release_note_required: true
---
- T456 — Production builds now ignore the generic `REPOHUB_DEV_BRIDGE` flag for full bridge control while preserving the default capture-only screenshot endpoint and explicit `REPOHUB_SMOKE_BRIDGE=1` smoke path.
  - Technical: release-mode bridge selection treats `REPOHUB_DEV_BRIDGE` as a debug-build-only control flag.
  - Risk/Migration: production smoke automation that needs UI-driving commands must use `scripts/launch_prod_smoke_bridge.sh` / `REPOHUB_SMOKE_BRIDGE=1`; screenshot capture-only workflows are unchanged.
