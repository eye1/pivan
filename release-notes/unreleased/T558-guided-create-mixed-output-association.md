---
task: T558
pr: 431
category: Fixed
release_note_required: true
---
- T558 / PR #431 — Restored guided Create-task Cockpit association and Planning artifacts when task creation succeeds with canonical helper warnings before its JSON result.
  - Technical: Live and resumed sessions share a bounded terminal-result parser that keeps malformed, arbitrary, ambiguous, and trailing output fail-closed.
  - Risk/Migration: none.
