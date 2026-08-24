---
task: T835
pr: pending
category: Fixed
release_note_required: true
---
- T835 — Remote CI workspace observation now isolates malformed task `kanban.json` metadata as an actionable unavailable task instead of failing the toolbar monitor with an internal observer error.
  - Technical: malformed JSON is not rewritten during observation, and well-formed neighboring task metadata continues to be observed.
  - Risk/Migration: affected task metadata still needs normal task-state repair; the monitor now stays available enough to identify it.
