---
task: T152
pr: pending
category: Fixed
release_note_required: true
---
- T152 — Fixed Pivan task PR creation so caller-relative task-local body files remain usable after the helper enters another source repository.
  - Technical: resolves relative body-file paths against the invocation directory before changing repository context.
  - Risk/Migration: none; absolute body-file paths remain supported.
