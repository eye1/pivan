---
task: T639
pr: pending
category: Changed
release_note_required: true
---
- T639 — GUI-started Pi RPC sessions now disable user-installed Pi extension discovery so stale global plugins do not affect normal Pivan sessions.
  - Technical: the native launch path adds Pi's supported `--no-extensions` flag while preserving session resume routing and built-in Pivan features.
  - Risk/Migration: none.
