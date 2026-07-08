---
task: T520
pr: pending
category: Changed
release_note_required: true
---
- T520 — Reduced live Pi session stream pressure by sharing Pi RPC event listeners across sessions, coalescing high-frequency stream updates, and precomputing ActivityFeed pairing work for large transcripts.
  - Technical: stream buffers flush on frame cadence and terminal events so final text, thinking, and tool-call content remains complete.
  - Risk/Migration: none.
