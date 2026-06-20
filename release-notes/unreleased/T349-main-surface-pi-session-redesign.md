---
task: T349
pr: pending
category: Changed
release_note_required: true
---
- T349 — Moved Pi session navigation into a new Sidebar Pi Sessions tab, docked the full Pi Harness in the first Cockpit Session tab, added an Editor toolbar New Pi Session action with `⌘⇧N`, and remapped Cockpit/Kanban shortcuts to `⌘5`/`⌘6`.
  - Technical: the old bottom Pi panel and persisted panel-height preference were removed; Pi session shell state now feeds the Sidebar list, Cockpit harness dock, toolbar action, and dev bridge from one shared frontend seam.
  - Risk/Migration: operators should use Sidebar `⌘4` for Pi session selection and Cockpit `⌘5` for the full live harness view.
