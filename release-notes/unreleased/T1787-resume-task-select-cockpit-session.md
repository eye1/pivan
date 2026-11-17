---
task: T1787
pr: pending
category: Fixed
release_note_required: true
---
- T1787 — Fixed Kanban Resume task so Cockpit Session shows the resumed AI session instead of the previously selected one.
  - Technical: Kanban Resume registrations now auto-focus the Sidebar AI Sessions selection like Kanban Start, including a repeated Resume that reuses the same RPC session id.
  - Risk/Migration: none.
