---
task: T1882
pr: pending
category: Changed
release_note_required: true
---

- T1882 — Cockpit navigation tabs now explain themselves on hover, and assistive technology reads the same help: Session, Indicators, Plan, Tech Spec, Checklist, Diff, Git, Debug, Details and Trace each show a short description of what the tab shows.
  - Technical: `title` and `aria-description` on existing `TaskCockpitTabs` buttons from one copy map in `TaskCockpitShell.tsx`; no layout, selection, badge or availability change. Friction and Smoke intentionally unchanged.
  - Risk/Migration: none. Keyboard-focus help is exposed to assistive technology only, not as a visible popover.
