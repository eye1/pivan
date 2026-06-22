---
task: T372
pr: pending
category: Changed
release_note_required: true
---

- T372 — Compacted the Cockpit task header and Cockpit tab rail so the active tab content area gets more usable vertical space.
  - Technical: CSS-only density pass on `.task-cockpit-surface` (gap 10→6px), `.task-cockpit-header` (padding 10/12→7/10px, radius 12→9px), `.task-cockpit-title` (15px), `.task-cockpit-live-row` (margin-top 6→3px), `.task-cockpit-tabs` (padding/gap 6→4px, radius 12→9px), and `.task-cockpit-tab` (min-height 30→26px, padding 5/10→3/8px, gap 6→4px, radius 9→7px). No JSX, tab order, labels, icons, ARIA/pressed, Diff badge, or task action changes.
  - Risk/Migration: none.
