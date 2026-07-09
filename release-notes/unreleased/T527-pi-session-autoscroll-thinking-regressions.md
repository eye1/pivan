---
task: T527
pr: pending
category: Fixed
release_note_required: true
---
- T527 — Restored Cockpit Session live Pi transcript follow-to-bottom behavior after late WebKit layout growth and hid malformed thinking redaction markers such as `<!-- —>` from visible thinking output.
  - Technical: adds a one-frame pinned-feed settle recheck and normalizes dash-only HTML-comment artifacts in thinking entries.
  - Risk/Migration: none.
