---
task: T1181
pr: pending
category: Changed
release_note_required: true
---

- T1181 — Built-in GUI launch, repair, dispatcher and resume prompts now ship with Pivan instead of reading editable workspace copies. Development and packaged apps use the same compiled corpus.
  - Risk/Migration: Existing legacy/custom prompt files remain untouched but cannot override built-in GUI prompts. New workspaces no longer receive built-in prompt seeds; custom Pi prompt discovery is unchanged. Prompt changes require a rebuilt/updated app. Reverting to an older editable-prompt runtime may require restoring its matching scaffold in newly created prompt-free workspaces; no automatic restoration or migration occurs.
