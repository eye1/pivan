---
task: T1080
pr: pending
category: Changed
release_note_required: true
---

- T1080 — Local validation spends less time starting publication-race test fixtures, and task guidance rehearses disposable smoke before expensive final CI to expose repairs earlier.
  - Technical: Unaffected fixture Git commands execute real Git directly; all race scenarios remain covered. Final synchronized-source validation and smoke, native evidence requirements and failure gates are unchanged. No validation-result cache is introduced.
  - Risk/Migration: Dispatcher guidance takes effect with a subsequent app update; source fixture improvements apply immediately to source validation.
