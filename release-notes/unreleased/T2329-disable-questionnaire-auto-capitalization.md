---
task: T2329
category: Fixed
release_note_required: true
---

- T2329 — Questionnaire custom "Other" inputs and comment textareas no longer auto-capitalize or autocorrect typed text.
  - Technical: Added `autoCapitalize="off"`, `autoCorrect="off"`, and `spellCheck={false}` to single-select/multi-select "Other" inputs and ordinary/confirmation comment textareas in `QuestionnaireToolWidget.tsx`.
  - Risk/Migration: none.
