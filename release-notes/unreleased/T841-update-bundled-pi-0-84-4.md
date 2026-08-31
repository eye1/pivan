---
task: T841
pr: pending
category: Changed
release_note_required: true
---
- T841 — Updated Pivan's bundled Pi CLI runtime to 0.84.4 so packaged GUI AI sessions use the current embedded Pi runtime.
  - Technical: Keeps GUI RPC sessions on the pinned `@earendil-works/pi-coding-agent` package with the existing external Node.js 22.19.0+ requirement.
  - Risk/Migration: Normal operators receive the updated runtime after a future Pivan app build/release/reinstall.
