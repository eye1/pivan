---
task: T1365
pr: pending
category: Fixed
release_note_required: true
---

- T1365 — Task creation now waits safely for existing Git index-lock contention before initial synchronization, and explains persistent or unsafe creation failures without blaming another ticket.
  - Technical: Initial waiting shares the existing 10-second recovery budget, revalidates repository inputs and never replays an attempted merge or removes a Git lock. Publication diagnostics preserve original errors and retained-state guidance.
  - Risk/Migration: Packaged users need a later compatible installer; a source merge does not update the installed helper.
