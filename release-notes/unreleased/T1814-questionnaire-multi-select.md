---
task: T1814
pr: pending
category: Added
release_note_required: true
---

- T1814 — Questionnaire questions can now allow several answers. When a model marks a question as multiple-choice, you get checkboxes ("Select all that apply") and can combine listed choices with Other; one message sends every selection.
  - Technical: a question opts in with an explicit `"multiSelect": true`; without it the question stays single-choice with radios and unchanged answer text. Multi-select answers are listed as nested `user selected` / `user wrote` lines (listed choices in payload order, then Other). The shared GUI clarification guidance documents the field.
  - Risk/Migration: no migration or settings. An older installed app ignores the field and shows a single-choice question, so install the matching app before relying on multi-select.
