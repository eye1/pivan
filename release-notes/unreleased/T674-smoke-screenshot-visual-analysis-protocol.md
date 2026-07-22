---
task: T674
pr: pending
category: Changed
release_note_required: true
---
- T674 — Kanban task-run smoke prompts now require agents to inspect captured screenshots and record a concise visual analysis before claiming visual smoke evidence complete.
  - Technical: preserves screenshot path/link, non-visual not-applicable, and capture-failure fallback rules while making path/link-only evidence insufficient.
  - Risk/Migration: none.
