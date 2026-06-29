---
task: T137
pr: pending
category: Fixed
release_note_required: true
---

- T137 — Fixed the Kanban Review/PR transition helper so autonomous PR-open runs remain running instead of being falsely routed to needs-operator when no HITL review gate is selected.
  - Technical: `--phase review-pr` now preserves scheduler run state `running`, while `--phase needs-operator` remains the explicit human-gate path; focused helper and prompt tests cover both paths.
  - Risk/Migration: none.
