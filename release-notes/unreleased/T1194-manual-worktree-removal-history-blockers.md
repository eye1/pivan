---
task: T1194
pr: pending
category: Fixed
release_note_required: true
---

- T1194 — Sources manual worktree removal no longer treats independently proved historical null ownership or unrelated workspace admission as current target use.
  - Technical: Supports uniquely associated receipt-less targets and the exact committed T0994 checklist-created recovery alongside T0969; confirmation rechecks original history and scoped admission evidence.
  - Risk/Migration: No task/history rewrite, receipt adoption, automatic-cleanup relaxation or live deletion. Installed behavior changes only after separately authorized matching package adoption.
