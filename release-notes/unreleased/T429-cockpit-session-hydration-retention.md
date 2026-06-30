---
task: T429
pr: pending
category: Fixed
release_note_required: true
---
- T429 — Hardened Cockpit Session compact-row hydration so older activity can expand original content more reliably, with a larger bounded recent-session window before entries are compacted or lazily demounted.
  - Technical: Doubles the Session full-activity, loaded-history, recent-visible, and completed-markdown windows while keeping diff-result retention bounded.
  - Risk/Migration: none.
