---
task: T738
pr: pending
category: Fixed
release_note_required: true
---
- T738 — Made Pi Markdown file references render as consistent clickable links in Cockpit Session and AI Trace.
  - Technical: shared lightweight Pi Markdown now recognizes conservative workspace-relative file references while preserving code spans, fenced code blocks, explicit Markdown links, and raw URLs.
  - Risk/Migration: none.
