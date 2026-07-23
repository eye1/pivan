---
task: T693
pr: pending
category: Fixed
release_note_required: true
---
- T693 — Isolated create-epic integration-test subprocesses from ambient Pivan workspace roots so GUI-launched validation cannot publish fixture epics into the selected workspace.
  - Technical: subprocess helpers now scrub inherited Pivan root variables while preserving explicit Git identity and HOME overrides.
  - Risk/Migration: no production create-epic behavior change; normal operators receive the safer test harness after a rebuild/reinstall or release.
