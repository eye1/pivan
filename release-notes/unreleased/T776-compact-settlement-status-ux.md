---
task: T776
pr: pending
category: Fixed
release_note_required: true
---

- T776 — Compact completion in Pi RPC sessions now settles without showing the missed-settlement recovery warning when compaction completed normally.
  - Technical: Non-compaction quiet-session recovery still reports the missed-settlement diagnostic and settles the turn once.
  - Risk/Migration: none.
