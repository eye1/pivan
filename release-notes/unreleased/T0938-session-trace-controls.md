---
task: T0938
pr: pending
category: Fixed
release_note_required: true
---

- T0938 — Session tool badges now show a navigation arrow, and Assistant and Thinking summaries offer compact AI Trace controls. Inspection selects the exact entry without resetting inline disclosure state when switching tabs.
  - Technical: Message pins retain frontend identity through streaming and compaction; missing or replaced history remains unavailable instead of selecting another entry.
  - Risk/Migration: none.
