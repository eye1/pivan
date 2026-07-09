---
task: T528
pr: 399
category: Changed
release_note_required: true
---
- T528 / PR #399 — Pi session tabs no longer expose sidebar double-click or F2 rename prompts; rename sessions with `/name <session-name>` in the Pi input instead.
  - Technical: Preserves the existing Pi RPC `set_session_name` command path and label synchronization after successful `/name` responses.
  - Risk/Migration: Operators who used tab double-click/F2 should switch to `/name <session-name>`.
