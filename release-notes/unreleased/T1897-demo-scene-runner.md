---
task: T1897
pr: pending
category: Added
release_note_required: true
---

- T1897 — Contributors can render committed demo scenes to PNG stills with `npm run demo:scene`, one command per scene file, on fictional data and without touching a real workspace.
  - Technical: scenes are validated before launch and run on their own owned `demo:open` instance; stills measure 1440×920 at 2x through the demo-only `demo-capture` bridge command, and never overwrite existing files. See `docs/dev-bridge/demo-mode.md`.
  - Risk/Migration: none; development builds only, and ordinary `capture-self` is unchanged.
