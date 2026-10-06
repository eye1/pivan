---
task: T1208
pr: pending
category: Fixed
release_note_required: true
---

- T1208 — INDEX audits now accept correctly generated dependency references, and explicit repair preserves them instead of removing valid blocker suffixes.
  - Technical: Generation, audit and repair share ordered, deduplicated blocker rendering; lifecycle-based progress warning severity and strict drift detection are unchanged.
  - Risk/Migration: No task-state migration or automatic repair. Installed tooling adopts the fix through a separately authorized compatible update.
