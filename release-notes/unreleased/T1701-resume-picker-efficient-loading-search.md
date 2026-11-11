---
task: T1701
pr: pending
category: Fixed
release_note_required: true
---

- T1701 — Browse Resume history 100 sessions at a time with Load more and Previous. All-local search reuses unchanged session metadata and cancels superseded work instead of accumulating transcript scans.
  - Risk/Migration: No saved histories are changed. Retry refreshes pages when the local catalog changes; first searches of uncached histories still read their metadata.
