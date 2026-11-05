---
task: T1596
pr: pending
category: Fixed
release_note_required: true
---

- T1596 — Agents now keep repository delivery tasks unfinished until all required PRs are confirmed merged. Only explicit operator acceptance can close a task with unfinished delivery; a queued merge handoff may end a session, not complete its task.
  - Technical: Aligns dispatcher, repair, resume, Create, bundled task/git guidance and workspace scaffold policy without changing attributed-finalization capability or merge controls.
  - Risk/Migration: Prospective guidance only; no historical task rewrite or automatic post-merge closer. Packaged instructions need a separately authorized compatible app update; source delivery does not install them.
