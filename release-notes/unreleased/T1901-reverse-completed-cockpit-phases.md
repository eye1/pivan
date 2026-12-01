---
task: T1901
pr: pending
category: Changed
release_note_required: true
---

- T1901 — The Cockpit Checklist now shows completed phases in reverse order, so the most recently listed finished phase appears first. Unfinished phases keep their usual order at the top.
  - Technical: Cockpit-only presentation change in `checklist-parser` and `StructuredChecklistPane`; the Editor preview, the Markdown source and nested checklist items keep their order.
  - Risk/Migration: none.
