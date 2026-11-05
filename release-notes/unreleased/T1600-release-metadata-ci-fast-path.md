---
task: T1600
pr: pending
category: Changed
release_note_required: true
---

- T1600 — Routine release-only version and note changes can skip heavyweight hosted CI after exact content verification, while required lightweight checks still validate all five version mirrors.
  - Technical: Whole-branch/main-push comparisons reject dependency, configuration, source, file-mode and ambiguous metadata changes; current-head merge evaluation uses the same reviewed proof and keeps historical/unknown-input safeguards.
  - Risk/Migration: Compatible installed merge-evaluator adoption is required for the new workflow. Main-history applicability refuses when the actual push base cannot be proven; no release, installation or validation bypass is implied.
