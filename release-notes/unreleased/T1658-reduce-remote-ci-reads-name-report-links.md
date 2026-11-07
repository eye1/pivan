---
task: T1658
pr: pending
category: Changed
release_note_required: true
---

- T1658 — Remote CI avoids repeated healthy job-detail reads, including newly enrolled completed runs, while continuing fresh discovery and safety checks. Current report links use workflow and check names, omit redundant passed job links, and keep the same complete labeled links in Copy.
  - Risk/Migration: Source delivery only; no monitoring eligibility, polling limits, merge-proof requirements or installed data changes.
