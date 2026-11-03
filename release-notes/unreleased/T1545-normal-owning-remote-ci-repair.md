---
task: T1545
pr: pending
category: Changed
release_note_required: true
---

- T1545 — Remote CI Repair now creates an ordinary owning task from a verified failed job, with explicit Create only or Create and start choices instead of an unowned repair session.
  - Technical: Duplicate clicks and interrupted publication retain one task identity; normal native Start binds the exact published task and commits once before launch. The repair owns its worktree, scratch, PR/CI and completion while original lifecycle and failure history stay intact.
  - Risk/Migration: Requires matching app and helper delivery. Existing repair sessions, historical nonexclusive receipts and resources are not automatically converted or adopted; installation and exact-target reconciliation remain separate.
