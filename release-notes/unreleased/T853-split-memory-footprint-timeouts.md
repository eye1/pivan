---
task: T853
pr: pending
category: Fixed
release_note_required: true
---
- T853 — Kept the toolbar memory indicator lightweight by showing the backend + frontend physical footprint when helper footprint diagnostics time out.
  - Technical: Separates primary app/WebContent footprint collection from secondary WebKit GPU/Networking diagnostic footprint collection.
  - Risk/Migration: none.
