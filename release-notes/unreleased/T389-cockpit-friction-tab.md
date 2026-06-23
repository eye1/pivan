---
task: T389
pr: 254
category: Added
release_note_required: true
---

- T389 / PR #254 — Added a Cockpit Friction tab after Trace so operators can read task-local `friction.md` findings in the live task cockpit, with an empty state when no findings have been recorded.
  - Technical: Cockpit task-artifact loading and file-watcher refresh now include the active version's optional `friction.md` alongside checklist, trace, and plan.
  - Risk/Migration: none.
