---
task: T215
pr: pending
category: Removed
release_note_required: true
---
- T215 — Removed the Kanban detail rail’s guardrail-entry section, empty state, and “Add guardrail result” dialog so the board no longer exposes premature manual guardrail capture UI.
  - Technical: keeps parsed guardrail metadata available for card overlays, autonomy gates, and scheduler decisions while deleting the unused capture modal/wiring.
  - Risk/Migration: none.
