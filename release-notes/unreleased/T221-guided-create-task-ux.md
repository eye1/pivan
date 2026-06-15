---
task: T221
pr: pending
category: Added
release_note_required: true
---
- T221 — Added a guided Create task entry point that captures a rough idea, selects an existing or new-epic target, and launches a dedicated Pi clarification session before any task ticket is created.
  - Technical: adds a prompt builder/session thunk plus focused modal UI and tests; the prompt reads canonical RepoHub task docs, performs duplicate checks, prefers the questionnaire add-on when available, and falls back to RPC-supported input/select/confirm questions.
  - Risk/Migration: none.
