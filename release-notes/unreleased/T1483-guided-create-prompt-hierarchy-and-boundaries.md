---
task: T1483
pr: pending
category: Changed
release_note_required: true
---

- T1483 — Guided Create prompts now separate supplied context, common creation requirements, screenshot retention and opted-in implementation handoff into a clearer heading hierarchy.
  - Technical: Both render paths share contract-block composition; app metadata, workspace summaries and image manifests are bounded as literal data while preserving template/operator provenance.
  - Risk/Migration: No workflow, consent or input-validation changes. Installed adoption requires a future compatible app build.
