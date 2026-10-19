---
task: T1371
pr: pending
category: Added
release_note_required: true
---

- T1371 — Source setup can use an explicitly selected primary checkout with `--repo <name> --repo-path <absolute-primary>`, including workspace repositories outside the application clone catalog.
  - Technical: Retains canonical worktree safety, source aliases and task repository metadata; existing name-only setup is unchanged.
  - Risk/Migration: Requires compatible installed helpers through a separately authorized update; no automatic catalog migration or live-workspace repair.
