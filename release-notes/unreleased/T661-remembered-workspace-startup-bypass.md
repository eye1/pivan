---
task: T661
pr: pending
category: Fixed
release_note_required: true
---
- T661 — Remembered valid workspaces now bypass first-run selection controls on startup while readiness checks continue to gate entry truthfully.
  - Technical: selected-workspace writes are acknowledged before runtime success, and remembered startup renders a readiness-only workspace state instead of select/clone/create controls.
  - Risk/Migration: none.
