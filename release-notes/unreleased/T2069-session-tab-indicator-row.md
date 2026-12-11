---
task: T2069
category: Changed
release_note_required: true
---

- T2069 — AI session rows now show type, status and pin on one bottom line, with × at the top right. Ordinary sessions get their own type icon.
  - Technical: Row footer moved out of the tab button so the pin stays a sibling button; tab name comes from title and status via aria-labelledby.
  - Risk/Migration: none.
