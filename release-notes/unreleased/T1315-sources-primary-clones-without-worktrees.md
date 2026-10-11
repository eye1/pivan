---
task: T1315
pr: pending
category: Changed
release_note_required: true
---

- T1315 — Clarified that Files → Sources includes valid local Primary clones independently of worktree presence, including after the last worktree disappears.
  - Technical: Added real-filesystem discovery/admission and connected browsing/refresh regressions. Current source already implements this behavior; no runtime fix or installed-build verification is claimed.
  - Risk/Migration: none; discovery boundaries and checkout admission are unchanged.
