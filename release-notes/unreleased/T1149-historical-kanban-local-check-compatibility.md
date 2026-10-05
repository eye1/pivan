---
task: T1149
pr: pending
category: Fixed
release_note_required: true
---

- T1149 — Local harness Check recognizes supported completed historical Kanban records and retained remote-CI coverage without rewriting their evidence.
  - Technical: Read-only archival integrity checks preserve strict current-task validation and reject malformed, unsupported or unsafe histories.
  - Risk/Migration: No record migration. Installed recovery requires a supported release and separately authorized installer adoption; merged source alone does not repair the installed Check.
