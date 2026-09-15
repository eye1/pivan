---
task: T0934
pr: pending
category: Changed
release_note_required: true
---

- T0934 — Successful checklist verification now shows approximate phase-leaf completion and reminds agents to review recorded task progress, without changing task state or close authority.
  - Risk/Migration: Success stdout includes two new advisory lines after the existing valid marker; validation errors and exit codes are unchanged. Available through a future packaged installer update.
- T0934 — Python harness validation now tests direct and source-wrapped Git consistently across local and hosted runs; Linux CI and nightly macOS validation share the managed Python 3.12 and pinned pytest inputs.
  - Technical: Helper readiness probes ignore caller Python import hooks without changing actual child environments or weakening interpreter-identity checks. Nightly macOS now includes the portable harness suite.
