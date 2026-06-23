---
task: T387
pr: pending
category: Fixed
release_note_required: true
---
- T387 — Restored Cockpit Session compact-entry expansion for resumed Pi sessions so older assistant, thinking, tool-input, and tool-result rows can hydrate original content from the durable session file when available.
  - Technical: refreshes compact hydrate references from the loaded Pi session history after resumed-session turns without retaining full historical bodies in Redux.
  - Risk/Migration: none.
