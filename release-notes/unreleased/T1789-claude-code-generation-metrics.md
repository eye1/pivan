---
task: T1789
pr: pending
category: Fixed
release_note_required: true
---

- T1789 — Claude Code Output now shows unavailable instead of mistaking output delivery speed for model-generation speed. Session Live/First, call counts and timing remain independent.
  - Technical: Explicit runtime measurement meaning prevents legacy or mixed-provider receipt pairs from becoming Claude Code generation evidence. The exact pinned extension also receives a checked build-time correction for rejected effort settings in replayed system messages.
  - Risk/Migration: No history migration or installed-runtime modification; other providers retain approximate delivery-speed semantics.
