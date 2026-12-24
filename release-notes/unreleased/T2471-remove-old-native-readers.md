---
task: T2471
category: Removed
release_note_required: true
---

- T2471 — The app reads only the current form of its saved session data, skill generations and caches.
  - Technical: old session-grouping names, timing schema 1, old measurement file names, `rh-*` skill generations, old delivery header and Coordinator notice text, older storage-cache versions and the `repos/_worktrees` scan.
  - Risk/Migration: the operator's saved files were converted once before this change; an unconverted old file is ignored or reported unavailable, never rewritten.
