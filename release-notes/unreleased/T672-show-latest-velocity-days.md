---
task: T672
pr: pending
category: Fixed
release_note_required: true
---
- T672 — Fixed the Kanban Velocity chart so opening the dialog or switching ranges shows the latest daily/weekly buckets by default.
  - Technical: Replaced the bespoke overflowing bar grid with an Apache ECharts stacked-bar viewport that defaults to the trailing bucket range while preserving accessible textual bucket details.
  - Risk/Migration: Adds Apache ECharts as a frontend dependency; no data migration required.
