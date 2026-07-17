---
task: T617
pr: pending
category: Changed
release_note_required: true
---

- T617 — Made the local full CI profile validate the Pivan release binary and macOS app bundle without generating the raw Tauri DMG, keeping local validation non-interactive.
  - Technical: `npm run ci:local-full` now calls `./build-prod.sh --bundles app`, while default production/release packaging still uses the configured bundle targets and explicit DMG helpers.
  - Risk/Migration: contributors should use explicit packaging helpers when they need DMG or installer artifacts; local full CI no longer creates them as a side effect.
