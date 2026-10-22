---
task: T1393
pr: pending
category: Added
release_note_required: true
---

- T1393 — Recover surviving current-workspace AI sessions, recent-file positions and prior navigation after a frontend-only reset, without restarting workers or replaying prompts and answers.
  - Risk/Migration: Full app restart still starts blank; drafts and physical file tabs are not restored. Incomplete recovery is reported without replacement execution. Pre-reset implementation handoffs are not replayed automatically; inspect the existing task before explicit start. No memory-growth prevention or installation is implied.
