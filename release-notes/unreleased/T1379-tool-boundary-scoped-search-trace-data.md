---
task: T1379
pr: pending
category: Fixed
release_note_required: true
---

- T1379 — Scoped searches containing a slash in a static rg/grep pattern and task trace bullets containing approximate durations no longer trigger false filesystem-boundary refusals.
  - Technical: Recognition is limited to proven direct search-pattern spans and numeric duration tokens in static task trace bullets. Real filesystem operands, adjacent commands, private paths and unsupported evaluation retain guard checks.
  - Risk/Migration: No settings or data migration; installed sessions gain the fix only through a separately authorized app update.
