---
task: T483
pr: pending
category: Changed
release_note_required: true
---
- T483 — About diagnostics now retain non-blocking startup readiness warnings, including workspace template drift, so operators can review warning details after the setup wizard proceeds.
  - Technical: startup readiness warnings are captured in a lightweight frontend diagnostics snapshot and rendered in a compact, scroll-bounded About diagnostics section.
  - Risk/Migration: none.
