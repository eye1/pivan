---
task: T2538
category: Changed
release_note_required: true
---

- T2538 — Finished tasks keep a small copy of what the Sessions card shows, so deleting an old session file later does not change the card.
  - Risk/Migration: in the first hourly runs Pivan adds this to existing finished tasks’ `kanban.json` files, which the next workspace sync commits.
