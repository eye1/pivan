---
task: T1059
pr: pending
category: Fixed
release_note_required: true
---

- T1059 — Harness Check now accepts retained task ownership in Implementation, QA, Review/PR and Integrate even after failed or stopped execution attempts. Intake and Done locks instead report explicit lane conflicts in both strict and Local Check modes.
  - Technical: Schema, malformed-lock, terminal-evidence, CI and ownership/admission gates remain independent; validation does not modify task or lock files, and scoped lock isolation is preserved.
  - Risk/Migration: Requires an authorized packaged-runtime upgrade; no task migration or automatic lock deletion. Previously warning-only Done locks now require lifecycle reconciliation.
