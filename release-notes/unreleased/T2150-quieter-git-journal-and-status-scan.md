---
task: T2150
category: Changed
release_note_required: true
---

- T2150 — Routine read-only Git and the Git panel's status scan no longer flood the Git operation journal or start a Python wrapper per query, which cuts background file-system and process load. Changes, failures and every command that can hold a Git lock are still recorded for lock diagnosis.
  - Technical: allowlisted lock-free read-only queries are recorded only on exit ≥ 128, a signal or a spawn failure; the status scan finds repositories by their `.git` entry and runs one direct `status --branch` per repository.
