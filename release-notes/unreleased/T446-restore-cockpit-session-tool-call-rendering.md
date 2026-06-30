---
task: T446
pr: pending
category: Fixed
release_note_required: true
---
- T446 — Restored Cockpit Session CLI completed tool-call entries so tool summaries remain visible while completed result/details stay collapsed until opened.
  - Technical: Paired tool results now lazy-attach details across read-equivalent, bash, edit/write, and generic completed tools.
  - Risk/Migration: none.
