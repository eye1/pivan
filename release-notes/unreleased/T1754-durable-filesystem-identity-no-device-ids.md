---
task: T1754
pr: pending
category: Fixed
release_note_required: true
---

- T1754 — Saved Pivan state (branch-health monitoring, worktree ownership, Remote CI repair requests, Pi session groupings and task Start/chain bindings) is no longer rejected or lost when the OS renumbers a disk's device ID, for example after a reboot, while real directory replacement is still refused.
  - Technical: Durable comparisons use inode/type/birth evidence instead of the historical `st_dev`; contemporaneous descriptor/mount checks are unchanged. Repair requests have a device-free key and still find device-keyed records; session-group sidecars are found by a bounded legacy lookup. Existing bytes and history are never rewritten on read.
  - Risk/Migration: none for operators; older app/runtime participants may not read newly written grouping sidecars or repair keys, so install app and runtime together.
