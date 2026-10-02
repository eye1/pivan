---
task: T1115
pr: pending
category: Added
release_note_required: true
---

- T1115 — Click workspace tmp `.log` paths in running tool commands or output to follow progress in a read-only live tab, with Pause/Follow controls and a bounded recent tail.
  - Technical: Reads are limited to 128 KiB / 1000 displayed lines; native selected-workspace checks reject traversal, symlinks and non-regular files. Ambiguous relative paths and shell expressions remain plain text.
  - Risk/Migration: none; ordinary editor saves, previews and transcript output tails are unchanged.
