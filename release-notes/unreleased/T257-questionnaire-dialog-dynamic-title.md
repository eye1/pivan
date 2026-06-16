---
task: T257
pr: pending
category: Changed
release_note_required: true
---
- T257 — Questionnaire dialogs can now show a requirement-specific title from RepoHub questionnaire protocol blocks while the inline activity feed label remains generic.
  - Technical: Adds an optional `title` field to `repohub-questionnaire` payload parsing and guided Create task prompt guidance.
  - Risk/Migration: Backward compatible; questionnaires without a title continue to show `Questionnaire`.
