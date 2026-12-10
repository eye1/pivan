---
task: T2029
category: Changed
release_note_required: true
---

- T2029 — The Remove dormant code guided Create brief now works through discovery paths, including a new retired-feature leftovers path, and reports which paths it ran and which it skipped.
  - Technical: `remove-dormant-code.md` gains a discovery-paths list (existing gates, larger units, retired-feature leftovers) with a ran/skipped report; the pinned test and the Remove dormant code summary in `docs/epic-task-templates.md` are updated to match.
  - Risk/Migration: prompt wording only; no change to category wiring, request fields or the creation flow.
