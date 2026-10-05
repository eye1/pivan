---
task: T1171
pr: pending
category: Changed
release_note_required: true
---

- T1171 — Run portable harness pytest with eight workers by default in local and hosted CI.
  - Technical: Installer and CI environments include pinned pytest-xdist and its execnet dependency; missing local parallel support fails with repair guidance.
  - Risk/Migration: No operator runtime is changed by this task; installer-managed Python receives the updated pins when the installer is run.
