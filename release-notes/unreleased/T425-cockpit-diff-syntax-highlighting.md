---
task: T425
pr: pending
category: Added
release_note_required: true
---
- T425 — Added Cockpit Diff syntax highlighting for common code and config files while preserving existing diff coloring, gutters, inline change highlights, and plaintext fallback behavior.
  - Technical: Highlighting is an opt-in render-time path for the Cockpit Diff pane with no new dependency, Redux storage, or retained per-diff cache.
  - Risk/Migration: none.
