---
task: T647
pr: pending
category: Fixed
release_note_required: true
---
- T647 — Restored Kanban **Resume task run** availability for blocked dispatcher tasks whose recorded Pi session has ended and whose exact local session file is available.
  - Technical: Kanban surfaces now classify live Pi RPC sessions from active session status instead of every registered Pi tab, preserving the existing exact-path and live-session safety gates.
  - Risk/Migration: none.
