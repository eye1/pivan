---
task: T618
pr: pending
category: Fixed
release_note_required: true
---
- T618 — Fixed guided Create task sessions so successful deterministic `pivan-harness create-task-stub --json` results register the created task in Cockpit even when the Pi provider reports tool-call arguments in the `arguments` field.
  - Technical: Preserves streamed `toolcall_end` arguments for backend-to-frontend tool-result correlation and adds T615 regression coverage for artifact loading.
  - Risk/Migration: none.
