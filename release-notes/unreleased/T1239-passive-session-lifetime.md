---
task: T1239
pr: pending
category: Added
release_note_required: true
---

- T1239 — Memory diagnostics can now report bounded weak lifetime observations for workspace summaries and session callbacks without a heap snapshot or forced garbage collection.
  - Technical: Commit-only observers keep at most 64 weak cells per role; explicit exports contain only epoch, support and numeric collection/noncollection/eviction counts. No timers, strong historical payload cache, session actions or Inspector changes.
  - Risk/Migration: Additive diagnostic field; requires the new app build. Noncollection is inconclusive, evictions/resets are not reclamation, and these counts do not measure memory savings or certify overnight stability.
