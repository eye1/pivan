---
task: T1510
pr: pending
category: Added
release_note_required: true
---

- T1510 — Cockpit Indicators now estimates the selected session's current context composition, including remaining capacity and unattributed occupied space. Unknown or stale readings are explicit rather than shown as empty.
  - Technical: Read-only correlated Pi snapshots, exclusive heuristic categories and capacity-based percentages; no extra model requests or retained raw transcript.
  - Risk/Migration: Estimates are not provider-exact token counts. No migration.
