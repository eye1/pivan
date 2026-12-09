---
task: T2015
category: Changed
release_note_required: true
---

- T2015 — Guided Create sessions now do requested mockups, spikes and comparisons themselves and record your choice before creating the ticket, and autostart no longer hands off a ticket whose first step waits on your decision.
  - Technical: guided-create-task.md gains a Phases rule with three examples and a Ready-to-create item; guided-create-autostart-handoff.md gains one gate bullet; prompt-structure test covers both.
  - Risk/Migration: none; Create prompt grows to about 9.5 KB, accepted over the 8 KB guide budget.
