---
task: T0936
pr: pending
category: Fixed
release_note_required: true
---

- T0936 — Safe standalone `printf` path displays no longer trigger false tool-boundary blocks when printing repository-root defaults. Filesystem operations alongside the display still receive boundary checks; shell evaluation, pipelines, redirections and ambiguous syntax remain outside this exception.
  - Risk/Migration: none; filesystem permissions and allowed roots are unchanged.
