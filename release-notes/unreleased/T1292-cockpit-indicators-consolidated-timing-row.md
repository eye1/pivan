---
task: T1292
pr: pending
category: Changed
release_note_required: true
---

- T1292 — Consolidate Cockpit Indicators into one compact, wrapping statistics row with cost, unchanged activity elapsed time and exclusive Idle, Model wait, Model stream and Tool execute totals. Session remains unchanged.
  - Technical: Phase totals measure observed current-connection wall time, count parallel tools once and reset on reconnect/session replacement; definitions and coverage stay in tooltips. Native saved call statistics remain unchanged.
  - Risk/Migration: No storage migration; phase totals are transient and may not sum to the retained activity interval.
