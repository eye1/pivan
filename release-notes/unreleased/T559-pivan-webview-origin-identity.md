---
task: T559
pr: pending
category: Changed
release_note_required: true
---
- T559 — Pivan WebView helpers now use Pivan-identifiable development and production origins while preserving bundled assets, isolated development ports, HMR, IPC, plugins, and capability security.
  - Technical: development uses `pivan.localhost`; production uses the supported `pivan://localhost` custom protocol and Tauri asset resolver.
  - Risk/Migration: none.
