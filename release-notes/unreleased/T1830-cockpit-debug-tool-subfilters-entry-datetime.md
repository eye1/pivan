---
task: T1830
pr: pending
category: Added
release_note_required: true
---

- T1830 — Cockpit Debug can filter tool activity by Read, Write/Edit or Other tools, each with its own count, and every entry now shows when it was recorded in your local date and time.
  - Technical: the three tool types replace the single Tool Calls checkbox (all off by default, session-local); Session tool inspection still reveals the exact call by enabling its type.
  - Risk/Migration: none.
