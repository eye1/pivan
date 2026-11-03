---
task: T1534
pr: pending
category: Added
release_note_required: true
---

- T1534 — Indicators now shows Nohup calls from available recorded Bash command inputs, with one-click inspection of the most recent matching call in AI Trace.
  - Technical: Counts canonical tool identities once, preserves proven command evidence through frontend compaction, and reports incomplete/unknown history without inferring background-job state.
  - Risk/Migration: none; no history scans, persistence changes or automatic navigation.
