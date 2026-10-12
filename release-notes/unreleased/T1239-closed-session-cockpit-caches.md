---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Release stale Cockpit diff and task-artifact results after session closure even when the view is hidden, while preserving other active sessions.
  - Technical: Refresh the bulk derived selector results after existing removal/clear facts; clearing weak memoization alone leaves the latest result retained.
  - Risk/Migration: No state migration, recovery change or forced GC. This addresses one demonstrated retention path, not the entire production memory footprint or every WebKit reset.
