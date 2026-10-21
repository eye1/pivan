---
task: T1391
pr: pending
category: Changed
release_note_required: true
---

- T1391 — Artifact Drive folder backups avoid repeated directory listings for unchanged and small-change runs while retaining checksum verification and zero-copy unchanged backups.
  - Technical: Run-scoped comparison inventories are discarded before a fresh batched verification pass. Duplicate-name, hash, local-mutation and partial-effect checks remain; immutable catalog backups are unchanged.
  - Risk/Migration: No migration or persistent cache. Changed files still upload in full; no remote deletion. Source delivery requires a separately authorized compatible install before installed behavior changes.
