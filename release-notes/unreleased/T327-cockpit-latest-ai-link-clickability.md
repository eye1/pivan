---
task: T327
pr: pending
category: Fixed
release_note_required: true
---

- T327 — Made Cockpit → Latest AI completed messages use the same safe clickable link behavior as Pi activity output, including raw URLs, Markdown links, and workspace/file links while keeping unsafe links inert.
  - Technical: reuses the Pi activity markdown renderer for completed Latest AI content while preserving the existing plain streaming preview.
  - Risk/Migration: none.
