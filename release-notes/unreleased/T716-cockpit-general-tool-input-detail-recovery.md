---
task: T716
pr: pending
category: Fixed
release_note_required: true
---
- T716 — Cockpit General tool-call rows now recover retained compacted bash command details so summaries and expanded Input sections show the command instead of the generic `shell command` fallback when bounded evidence exists.
  - Technical: General derivation now prefers full tool-use input, then streaming args, then compacted bounded input detail while preserving result-size and duration ranking.
  - Risk/Migration: none.
