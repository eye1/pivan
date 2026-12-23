---
task: T2463
category: Changed
release_note_required: true
---

- T2463 — Pivan automatically commits and pushes Markdown feature briefs saved directly in an epic’s `briefs/` folder, including filenames with spaces or accented letters. No separate publishing step is needed.
  - Migration: After installing the release, move existing briefs from `content/` by hand. If your workspace defaults include a “Publishing feature briefs” workaround, remove that paragraph.
