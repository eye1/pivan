---
task: T616
pr: pending
category: Changed
release_note_required: true
---
- T616 — Kept new Cockpit Session initial prompts expanded while they are recent context, then let them collapse once later activity pushes them into the backlog.
  - Technical: Reuses the ActivityFeed recent visible non-user window for initial-prompt entries while preserving summary metadata and Copy prompt access.
  - Risk/Migration: none.
