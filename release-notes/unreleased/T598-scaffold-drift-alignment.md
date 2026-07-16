---
task: T598
pr: 475
category: Fixed
release_note_required: true
---
- T598 / PR #475 — Aligned the app-maintained workspace scaffold with current rh-task Kanban metadata guidance and the selected workspace Kanban schema docs so startup/About diagnostics no longer report false template drift for those files.
  - Technical: Preserves strict terminal schema validation while keeping active local Check warning-policy documentation in sync.
  - Risk/Migration: Existing workspaces may need to update their template-owned docs/schema files or install this app update before the warning disappears.
