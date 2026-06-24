---
task: T397
pr: pending
category: Changed
release_note_required: true
---
- T397 — Switching between individual Sidebar Pi Sessions rows now preserves the active Cockpit rail tab when Cockpit is already visible.
  - Clicking a different Pi session row while Cockpit is open on Trace, Plan, Diff, Latest AI, General, or Details keeps that rail selected instead of forcing Cockpit back to the Session rail.
  - When Cockpit is hidden/not visible, row clicks keep the previous behavior: reveal Cockpit and land on the Session rail.
  - Explicit launch flows (New Pi Session, Guided Create task, Kanban Start, dev-bridge open-pi-session) still land on Cockpit Session.
  - Risk/Migration: none. The top-level Sidebar Pi Sessions tab remains view-only; no persistent state was added.
