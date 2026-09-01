---
task: T849
pr: pending
category: Fixed
release_note_required: true
---
- T849 — Reduced native git-sync file-watcher freezes by batching pending-path Redux updates during watcher bursts.
  - Technical: coalesced watcher windows now dispatch one batched git-sync action instead of one action per changed path.
  - Risk/Migration: none.
