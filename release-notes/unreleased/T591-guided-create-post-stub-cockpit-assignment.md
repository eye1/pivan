---
task: T591
pr: pending
category: Fixed
release_note_required: true
---

- T591 — Fixed guided Create sessions so Cockpit associates the creating Pi session with the exact task stub it just published and refreshes the new task artifacts.
  - Technical: recognizes current Pi RPC bash tool/result envelopes without weakening canonical stub-evidence validation.
  - Risk/Migration: none.
