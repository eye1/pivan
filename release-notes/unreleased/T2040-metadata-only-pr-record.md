---
task: T2040
category: Added
release_note_required: true
---

- T2040 — Operators can record or correct a task's PR link, state and CI with one `pivan-harness kanban-pr-record` command, including on closed tasks, without changing its worker or stage history. PR-recording failures now print this command.
  - Technical: `kanban-pr-record` reuses the shared PR recorder (row matching, identity checks, writer lease, atomic write) and only changes the target PR entry.
  - Risk/Migration: none.
