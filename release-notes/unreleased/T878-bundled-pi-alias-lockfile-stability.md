---
task: T878
pr: pending
category: Fixed
release_note_required: true
---

- T878 — Bundled Pi preparation through task source aliases now preserves the tracked lockfile, including checkout paths containing spaces.
  - Technical: npm uses a physical package directory and consumes existing locks with `npm ci`; missing-lock bootstrap and verified warm-runtime reuse remain supported.
