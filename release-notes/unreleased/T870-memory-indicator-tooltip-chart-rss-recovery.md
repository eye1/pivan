---
task: T870
pr: pending
category: Fixed
release_note_required: true
---

- T870 — Keep the editor memory indicator compact with its chart in the tooltip, and show clearly labelled backend-plus-frontend RSS when physical footprint is unavailable.
  - Technical: Retry failed footprint collections after five seconds, prevent overlapping indicator polls, and clear outdated readings on request failure. RSS never contributes to the footprint growth signal.
  - Risk/Migration: RSS and physical footprint use different accounting; RSS may count shared pages more than once. No migration required.
