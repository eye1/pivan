---
task: T692
pr: pending
category: Changed
release_note_required: true
---
- T692 — Made the Editor toolbar remote-CI indicator compact and task-aware, with active remote-CI observation idling when no task-linked requests are pending and refreshing about once per minute while work remains.
  - Technical: adds bounded tooltip task references for pending/failed/unavailable remote-CI work while keeping local harness Check separate from remote-CI hygiene.
  - Risk/Migration: none.
