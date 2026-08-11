---
task: T749
pr: pending
category: Changed
release_note_required: true
---
- T749 — Pi RPC Bash tool calls now receive reusable Pivan session context so task and epic paths can be referenced with quoted `PIVAN_*` variables instead of repeated per-command shell setup.
  - Technical: roots remain exported for every Pi RPC session; task, epic, and repo/worktree facts are allowlisted and unset when unknown.
  - Risk/Migration: existing prompts and commands continue to work; agents should prefer the reusable quoted variables when available.
