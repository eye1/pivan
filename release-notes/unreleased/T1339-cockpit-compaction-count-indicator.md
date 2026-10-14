---
task: T1339
pr: pending
category: Added
release_note_required: true
---

- T1339 — Cockpit Indicators shows Compactions when the selected saved Pi session has successful manual or automatic compactions, including earlier connections and retained branches. Zero or unavailable counts remain hidden.
  - Technical: Read-only structural snapshots replace totals without changing compaction behavior or run settlement.
  - Risk/Migration: No migration; legacy or incomplete histories hide the indicator.
