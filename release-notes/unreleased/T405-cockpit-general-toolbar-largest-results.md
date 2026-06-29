---
task: T405
pr: pending
category: Changed
release_note_required: true
---

- T405 — Updated Cockpit General with a compact live-session context toolbar and a largest exact tool-results widget so operators can quickly spot high-volume Pi RPC tool outputs.
  - Technical: ranks completed tool results only when exact retained content bytes or read-size metadata is available; unavailable sizes are excluded rather than estimated.
  - Risk/Migration: none.
