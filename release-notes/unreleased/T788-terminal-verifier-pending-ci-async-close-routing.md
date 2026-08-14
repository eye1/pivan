---
task: T788
pr: pending
category: Fixed
release_note_required: true
---
- T788 — Fixed Kanban terminal verification so merged, locally validated tasks can close when registered asynchronous hosted checks are evidenced by a PR-body task backlink marker instead of stopping only for stale pending check metadata.
  - Technical: Generic task-link placeholders still do not suppress pending checks; the verifier requires matching PR/repo/branch metadata and registered async CI text.
  - Risk/Migration: packaged harness users receive the fix after reinstall/release.
