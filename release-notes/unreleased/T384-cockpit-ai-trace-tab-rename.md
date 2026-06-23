---
task: T384
pr: pending
category: Changed
release_note_required: true
---
- T384 — Renamed the Cockpit AI activity tab from "Latest AI" to "AI Trace" (title-case, matching sibling tabs like Session, General, Diff) and updated the in-tab heading from "Latest AI message" to "AI Trace" for consistency.
  - Technical: Pure visible-copy change to `src/surfaces/TaskCockpitPane.tsx`; no behavior, state, or layout changes.
  - Risk/Migration: none.
