---
task: T484
pr: pending
category: Added
release_note_required: true
---
- T484 — Added right-click file actions to Sidebar Diff rows and Files search results, matching the Files tree quick actions while preserving existing click-to-open behavior.
  - Technical: Reuses a shared file context-menu component and suppresses Delete for deleted Diff entries.
  - Risk/Migration: none.
