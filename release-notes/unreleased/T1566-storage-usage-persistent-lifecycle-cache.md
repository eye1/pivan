---
task: T1566
pr: pending
category: Changed
release_note_required: true
---

- T1566 — Storage estimates now reuse persistent per-root samples, prioritize active work, and refresh closed-task data less often without excluding it from totals. Larger bounded initial collection and localized disappearing-directory recovery improve progress on busy trees.
  - Technical: Files reports honest oldest/mixed-age and uncertain-clock provenance; Scheduler distinguishes refreshed/reused/pending roots and memory-only cache degradation. Scope-bound checksummed atomic cache generations preserve physical scratch semantics, no-follow containment and known-shared deduplication.
  - Risk/Migration: Estimates remain best-effort allocated blocks, not reclaimable space or atomic snapshots. No measured-content migration, retention change or new watcher; incompatible derived caches rebuild safely. Source delivery does not install the matching app.
