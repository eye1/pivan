---
task: T823
pr: pending
category: Fixed
release_note_required: true
---
- T823 — Fixed Kanban terminal verification so merged task-linked PRs with green local evidence no longer route to operator handoff solely because hosted checks are still pending async hygiene.
  - Technical: keeps failed checks, explicit hosted-CI/HITL gates, missing evidence, and ambiguous PR linkage blocking.
  - Risk/Migration: packaged harness update takes effect after rebuild/reinstall or the next release.
