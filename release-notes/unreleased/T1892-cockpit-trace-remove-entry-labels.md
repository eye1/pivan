---
task: T1892
pr: pending
category: Changed
release_note_required: true
---

- T1892 — Cockpit Trace entry cards no longer show the generic "Latest entry" and "Trace entry" labels above each timestamp, making the timeline easier to scan. Timestamps, titles, content and newest-first order are unchanged; the Editor trace preview and Cockpit Friction are unaffected.
  - Technical: Local `showEntryLabels={false}` opt-out on the shared `TracePreviewPane`, used only by `TaskCockpitTraceTab`; default remains `true`.
  - Risk/Migration: none.
