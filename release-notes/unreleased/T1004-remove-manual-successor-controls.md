---
task: T1004
pr: pending
category: Removed
release_note_required: true
---

- T1004 — Removed the obsolete Automatic successor controls from Kanban and Cockpit details, eliminating their refresh-driven layout shifts and background probes.
  - Technical: Removed panel-only frontend and native authorization/read paths; Start and explicit-chat chain approval/revocation and verified automatic handoff remain supported.
  - Risk/Migration: No metadata or retained-history migration. Manage chains through canonical declarations and existing Start/chat approval.
