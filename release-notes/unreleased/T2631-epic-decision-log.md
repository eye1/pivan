---
task: T2631
category: Changed
release_note_required: true
---

- T2631 — Each epic has one decision log that keeps what you decided, turned down or corrected, and assistants check it before proposing.
  - The epic assistant's and Duty's Trace tab is now **Decisions**. Duty turns repeated corrections into at most one proposed rule a week, and both start with your workspace defaults.
  - Migration: `epics/<epic>/decisions.md` replaces the epic-root `trace.md`, which `trace append` now refuses. Existing files are not converted automatically.
