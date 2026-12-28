---
task: T2569
category: Added
release_note_required: true
---

- T2569 — Kanban analytics shows **Cost by session type**: what sessions cost each day, week or month, stacked by planning, implementation, review, follow-up, friction, epic assistant, duty and other.
  - Technical: past days come from a saved file in the app data directory that is updated in the background; unchanged transcripts are not read again, and deleted ones keep their cost.
  - Risk/Migration: the first update reads every local transcript once. Older sessions without a saved role show as Other.
