---
task: T2471
category: Internal
release_note_required: true
---

- T2471 — A frontend push with a stale size record is now refused locally instead of failing hosted checks.
  - Technical: pre-push runs both `check_frontend_*.mjs` record checks for frontend pushes, with or without Knip.
  - Risk/Migration: none.
