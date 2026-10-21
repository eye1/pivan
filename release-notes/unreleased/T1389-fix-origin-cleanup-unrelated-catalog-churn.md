---
task: T1389
pr: pending
category: Fixed
release_note_required: true
---

- T1389 — Safely eligible origin branches can be cleaned up despite unrelated tasks' PR/CI bookkeeping. Fresh ownership discovery still preserves branches with new competing claims, changed origins or local work.
  - Risk/Migration: No policy or metadata migration; adoption requires a separately authorized app/harness update.
