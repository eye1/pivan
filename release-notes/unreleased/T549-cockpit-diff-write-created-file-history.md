---
task: T549
pr: pending
category: Fixed
release_note_required: true
---
- T549 — Cockpit Diff now preserves Pi `write`-created files as truthful write/new-file history in live and resumed sessions, including retained harness/task-state writes revealed by the existing opt-in toggle.
  - Technical: keeps canonical live event deduplication and distinguishes durable resumed write-finalizer payloads from explicit input-preview fallback provenance.
  - Risk/Migration: none.
