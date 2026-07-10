---
task: T546
pr: pending
category: Fixed
release_note_required: true
---

- T546 — Pi session tabs now keep Pi's persisted display name across launch, `/name`, state refresh, and resume instead of being overwritten by task or Kanban metadata.
  - Technical: new sessions persist their human-friendly tab label, while legacy unnamed resumed sessions receive a persisted `Pi N` name.
  - Risk/Migration: none; historical session files are named only when opened or resumed.
