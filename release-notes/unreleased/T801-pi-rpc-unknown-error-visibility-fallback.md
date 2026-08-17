---
task: T801
pr: pending
category: Fixed
release_note_required: true
---
- T801 — Pi RPC provider/runtime failures such as Codex usage-limit errors now fail closed into visible Cockpit Session errors instead of being reduced to quiet status or ignored unknown events.
  - Technical: adds fallback routing for failed prompt responses, immediate send rejections, and unknown error-shaped Pi RPC events while preserving context-overflow compaction recovery.
  - Risk/Migration: none.
