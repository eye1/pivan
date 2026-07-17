---
task: T628
pr: pending
category: Changed
release_note_required: true
---
- T628 — Added Kanban task-run prompt guidance that keeps chatty validation, CI, and log output bounded by saving full logs to artifacts and showing concise excerpts in the session.
  - Technical: The one-session dispatcher prompt now names common high-output command families and an excerpt budget so future runs preserve evidence without flooding the Pi context.
  - Risk/Migration: none.
