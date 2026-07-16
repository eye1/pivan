---
task: T605
pr: pending
category: Fixed
release_note_required: true
---
- T605 — Fixed guided task creation registration when the helper is run through the current workspace-scoped shell wrapper, so newly created tasks appear in Cockpit with their artifacts inspectable.
  - Technical: preserves strict workspace, task identity, and originating-session validation before assigning the created task.
  - Risk/Migration: none.
