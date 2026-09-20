---
task: T0953
pr: pending
category: Removed
release_note_required: true
---

- T0953 — Task runs no longer receive a wall-clock deadline. Start and explicit Resume continue according to unfinished work, real blockers and selected safety gates.
  - Technical: Legacy deadline metadata is inert and disappears on normal writes; historical timeout outcomes and session evidence remain readable. Request, process and network timeouts are unchanged.
  - Risk/Migration: No bulk migration or automatic restart. Existing stopped tasks require explicit Resume. The old stock workspace template field is ignored in memory; customized deadline instructions require explicit template alignment. A subsequent app/runtime update is required for packaged behavior.
