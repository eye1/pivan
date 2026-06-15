---
task: T234
pr: pending
category: Changed
release_note_required: true
---
- T234 — Simplified Kanban task details by removing the low-signal advanced policy/debug metadata section while keeping Start task, Resume task run, and terminalization signals visible.
  - Technical: scheduler writeback now omits generic one-click policy boilerplate unless task-specific exceptions exist, preserves historical parser compatibility, and relies on the Pi session plus terminal verifier instead of hidden manual outcome controls.
  - Risk/Migration: existing `kanban.md` policy fields continue to parse; new scheduler writes are less noisy.
