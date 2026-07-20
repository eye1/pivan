---
task: T646
pr: pending
category: Fixed
release_note_required: true
---

- T646 — Made Kanban and Cockpit Details surface repository PR/review/CI evidence in a dedicated section for completed multi-repo tasks.
  - Technical: Reuses canonical `kanban.json` `repositories[].pullRequests[]` metadata and preserves recorded `ci: "none"` values distinctly from missing CI.
  - Risk/Migration: none.
