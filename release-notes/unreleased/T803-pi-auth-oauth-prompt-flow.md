---
task: T803
pr: pending
category: Fixed
release_note_required: true
---
- T803 — Fixed Pivan's Pi `/login` OAuth flow so provider prompts such as browser/device selection, auth URLs, device codes, and manual-code entry are bridged through the GUI instead of cancelling as soon as Pi asks for input.
  - Technical: adds a secret-safe live auth operation protocol between the bundled Pi helper, Tauri backend, and `PiAuthDialog` while preserving API-key login and logout behavior.
  - Risk/Migration: none.
