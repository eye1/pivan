---
task: T1767
pr: 1045
category: Changed
release_note_required: true
---

- T1767 / PR #1045 — Assistants now carry out requested workspace administration, supplied skill/package installation, app open/rebuild/restart and debugging without first asking for a task. Development, substantive policy changes, releases and other risky delivery still need one, and publishing to main still needs your explicit approval.
  - Risk/Migration: bundled guidance and the epic-assistant prompt take effect after a matching app update; align an existing workspace `AGENTS.md` separately.
