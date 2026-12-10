---
task: T2039
category: Added
release_note_required: true
---

- T2039 — Each merged PR now gets a change-size breakdown by category and language, in lines and characters, recorded with the task and posted as one PR comment.
  - Technical: measured from the merged commits with plain Git and optional `.pivan/change-size.json` repo rules; a failed measurement never blocks a merge.
  - Risk/Migration: none; older tasks have no breakdown.
