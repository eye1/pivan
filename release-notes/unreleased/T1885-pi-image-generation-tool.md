---
task: T1885
pr: pending
category: Added
release_note_required: true
---

- T1885 — Ask an AI session to generate an image using your OpenRouter or Radius credentials; receive a clickable path to a new image file, with generation usage counted in the session.
  - Risk/Migration: Each generation request is paid. Existing files are never overwritten; the tool follows the session's filesystem boundary.
