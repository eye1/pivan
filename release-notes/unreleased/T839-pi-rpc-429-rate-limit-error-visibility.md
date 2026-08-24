---
task: T839
pr: pending
category: Fixed
release_note_required: true
---
- T839 — Fixed Pi RPC provider 429 rate-limit failures so they appear as visible Cockpit Session errors and settle the run idle/recoverable instead of being swallowed or left busy.
  - Technical: expands Rust Pi RPC error/session-history classification and frontend terminal response handling for `Provider returned error`, code 429, and rate-limit metadata.
  - Risk/Migration: none.
