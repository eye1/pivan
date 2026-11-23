---
task: T1854
pr: pending
category: Changed
release_note_required: true
---

- T1854 — About's Runtime CLI tools now list Pivan-provided tools first and mark them consistently as Pivan-managed; detected tools follow, with Node and npm kept together and clearly marked as not bundled with Pivan.
  - Technical: Presentation-only grouping in `aboutSummary.ts`, shared by the About list and Copy diagnostics; native collection and resolution are unchanged.
  - Risk/Migration: none.
