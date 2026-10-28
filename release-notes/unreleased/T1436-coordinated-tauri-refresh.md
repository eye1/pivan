---
task: T1436
pr: pending
category: Changed
release_note_required: true
---

- T1436 — Refresh the Tauri 2 desktop framework and native plugins together, including upstream IPC/event cleanup and filesystem safety fixes.
  - Technical: Update the JavaScript API/CLI and matched Rust framework, build, dialog, filesystem, opener and window-state dependencies without changing application commands, capabilities or bundled resources.
  - Risk/Migration: No workspace migration or app installation is performed by this change; development builds require Rust 1.90 or newer. Node 22 and Python 3.12 remain supported.
