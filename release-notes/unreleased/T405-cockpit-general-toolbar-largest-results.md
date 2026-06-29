---
task: T405
pr: pending
category: Changed
release_note_required: true
---

- T405 — Updated Cockpit General with a compact live-session context toolbar for Pi session label and persisted session path plus a largest exact non-read tool-results widget so operators can quickly spot high-volume Pi RPC tool outputs without duplicating file-read surfaces.
  - Technical: ranks completed non-read tool results only when exact retained content bytes is available; read/file results and unavailable sizes are excluded rather than estimated.
  - Risk/Migration: none.
