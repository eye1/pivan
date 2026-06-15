---
task: T226
pr: pending
category: Added
release_note_required: true
---
- T226 — Added optional quick-task templates to the Create task flow so operators can keep creating any generic ticket or launch Pi clarification for friction scans, test-coverage work, or bounded refactor candidates.
  - Technical: keeps canonical task creation inside Pi while preserving the generic guided prompt path, passing category-specific prompt guidance only for selected quick templates, requiring explicit target selection, and adding a bounded recent-session lookback for friction scans.
  - Risk/Migration: none.
