---
task: T1541
pr: pending
category: Changed
release_note_required: true
---

- T1541 — Task close now explains scratch placement with bounded read-only diagnostics; size alone only warns, while positively proven substantial misplaced Cargo/Node outputs without justified recovery refuse a new close.
  - Technical: Exact-tree recovery declarations, category/hold proof and incomplete-scan diagnostics preserve attributed completion and already-accepted close tails.
  - Risk/Migration: Requires matching runtime/guidance adoption; no cleanup, hold clearing, retention-window change or historical task rewrite.
