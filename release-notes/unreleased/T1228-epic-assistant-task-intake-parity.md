---
task: T1228
pr: pending
category: Fixed
release_note_required: true
---

- T1228 — Clarify that epic-assistant ticket creation and packet enrichment keep new tickets Not started in Intake until explicit execution intent.
  - Technical: Bundled and fallback prompts distinguish preparation from Start and explain persisted versus derived Kanban lanes; regressions preserve existing execution and saved lanes.
  - Risk/Migration: No schema changes or historical task resets. New guidance requires a compatible app update and a fresh session; source delivery does not update installed or in-flight prompts.
