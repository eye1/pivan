---
task: T330
pr: pending
category: Fixed
release_note_required: true
---
- T330 — Clicking the harness/control CI indicator in the editor toolbar now opens the expected GitHub Actions destination in the system browser instead of doing nothing.
  - Technical: Replaced the runtime no-op `window.open` click handler with the app-supported `@tauri-apps/plugin-opener` `openUrl` path used by other external-link surfaces. Navigation target model (current run vs repository Actions vs inert) is unchanged.
  - Risk/Migration: none.
