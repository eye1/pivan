---
task: T233
pr: pending
category: Fixed
release_note_required: true
---
- T233 — Fixed Pi RPC context-overflow recovery so the GUI follows pi auto-compaction instead of leaving the session in a terminal error state.
  - Technical: maps pi `compaction_start`/`compaction_end` events, detects `context_length_exceeded` provider errors, shows the CLI-equivalent overflow compaction status, and suppresses transient overflow errors while recovery is active.
  - Risk/Migration: none.
