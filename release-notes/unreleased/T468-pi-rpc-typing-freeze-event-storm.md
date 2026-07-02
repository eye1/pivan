---
task: T468
pr: pending
category: Fixed
release_note_required: true
---
- T468 — Reduced Pi RPC streaming churn so typing stays responsive while active sessions are receiving output.
  - Technical: keeps Pi session status selectors reference-stable when stream activity changes do not change session status, avoiding unnecessary full session-shell rerenders.
  - Risk/Migration: none.
