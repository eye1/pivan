---
task: T477
pr: pending
category: Changed
release_note_required: true
---

- T477 — Updated Cockpit General read-size summaries so repeated reads of the same file aggregate into one consumed-size row, partial reads count the returned bytes, and redundant raw `read` row labels are removed.
  - Technical: `Largest files read` now ranks paths by aggregate exact bytes from successful read-equivalent results while preserving unavailable-size fallback counts.
  - Risk/Migration: none.
