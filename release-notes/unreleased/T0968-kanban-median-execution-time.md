---
task: T0968
pr: pending
category: Changed
release_note_required: true
---

- T0968 — Kanban analytics now shows median execution time from first Implementation entry to completion, excluding pre-implementation backlog and planning while retaining later waits.
  - Technical: Reuses explicit phase/lane history and records future implementation entries without resetting the first start on retries. Completion bars, minute units and the five-ticket bucket minimum are unchanged.
  - Risk/Migration: Tickets without reliable implementation-start evidence are excluded from duration samples, with excluded counts shown; no historical task files are rewritten.
