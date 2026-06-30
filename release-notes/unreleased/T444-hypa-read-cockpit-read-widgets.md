---
task: T444
pr: pending
category: Fixed
release_note_required: true
---
- T444 — Restored Cockpit read widgets, Largest tool results exclusion, and Session tab read-file references for Hypa-enabled Pi sessions (`hypa_read`).
  - Technical: Added shared `isReadEquivalentTool()` predicate in `src/lib/pi.ts` that treats both `read` and `hypa_read` as read-equivalent. Applied to Cockpit General Markdown/Skills&commands read widgets, Largest tool results exclusion, Session tab CLI feed rendering, streaming tool kind detection, and activity-log compaction exact-result-bytes exclusion.
  - Risk/Migration: none.
