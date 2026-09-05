---
task: T854
pr: pending
category: Changed
release_note_required: true
---
- T854 — Updated Pivan's bundled Pi CLI runtime to 0.85.0 so packaged GUI RPC sessions use the current embedded Pi runtime.
  - Technical: Keeps GUI RPC sessions on the pinned `@earendil-works/pi-coding-agent` package with the existing external Node.js 22.19.0+ requirement.
  - Risk/Migration: Operators receive the updated bundled runtime after a future Pivan build/release/reinstall; no runtime-source policy change.
