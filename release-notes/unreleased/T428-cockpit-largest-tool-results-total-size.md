---
task: T428
pr: 299
category: Changed
release_note_required: true
---
- T428 / PR #299 — Added a session-wide total-size badge to Cockpit General’s Largest tool results widget so operators can see the total exact bytes represented by non-read tool outputs.
  - Technical: totals all exact non-read result records before the existing top-10 display cap and preserves unavailable-size copy for legacy/no-source records.
  - Risk/Migration: none.
