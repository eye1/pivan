---
task: T0210
pr: pending
category: Fixed
release_note_required: true
---

- T0210 — Checked merges recognize the reviewed trainer repository's PR Validate coverage instead of applying Pivan's CI classifier, while keeping provider protections and exact-head checks mandatory.
  - Technical: Foreground and acknowledged delayed merges share repository-bound workflow selection, current-attempt job/source checks and explicit non-PR nightly applicability. Unsupported or changed coverage still refuses safely.
  - Risk/Migration: Source delivery only; installed participants need a compatible release. No protection bypass, trainer change or historical migration.
