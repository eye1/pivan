---
task: T552
pr: 424
category: Changed
release_note_required: true
---

- T552 / PR #424 — Split shared Kanban and Cockpit task details into separate PR, CI, and review-state fields so each status is easier to scan while retaining PR links and task backlinks.
  - Technical: preserves canonical per-repository/per-PR ordering and metadata while keeping the existing no-PR autonomy signal and CI monitor behavior.
  - Risk/Migration: none.
