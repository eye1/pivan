---
task: T873
pr: pending
category: Fixed
release_note_required: true
---

- T873 — Frontend lint now reliably rejects user-intent dispatch inside React effects, including imported aliases and namespace calls, with regression-tested architecture boundaries.
  - Technical: preserves deferred gesture handlers and type-only exports; adds low-noise SonarJS inverted-boolean and collection-overwrite checks with documented coverage and limitations.
  - Risk/Migration: development/CI enforcement only; no app behavior or migration changes.
