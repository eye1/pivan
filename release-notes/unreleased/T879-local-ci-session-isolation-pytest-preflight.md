---
task: T879
pr: pending
category: Fixed
release_note_required: true
---
- T879 — Local CI now isolates inherited Pi session routing from tests, including nested Bash hooks and indexed source repositories, while preserving build and cache controls.
  - Technical: Profiles selecting portable pytest check its usable Python entry point before dependency installation, project checks or nightly probes, with actionable interpreter diagnostics and no automatic installation.
