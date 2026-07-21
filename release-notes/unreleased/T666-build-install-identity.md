---
task: T666
pr: pending
category: Fixed
release_note_required: true
---
- T666 — Added build/install source identity evidence so local rebuilds can distinguish current unreleased source from stale installed Pivan bundles even when the app version has not changed.
  - Technical: production builds now inject the git commit into About diagnostics, install/build scripts print the dirty/clean source identity plus explicit smoke/identity follow-up commands, and explicit production smoke bridge launches can run alongside an active operator app without killing it.
  - Risk/Migration: no data migration; contributors should use the printed identity and `scripts/prod_app_identity.sh --app <path>` when validating locally rebuilt apps.
