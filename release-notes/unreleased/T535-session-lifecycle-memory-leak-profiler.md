---
task: T535
pr: pending
category: Added
release_note_required: true
---

- T535 — Added a reusable session lifecycle memory profile that repeats Pi session open/run/close/settle cycles and reports conservative retained-memory trend classifications.
  - Technical: The profiler records build identity, process memory buckets, DOM/session lifecycle counters, and redacted activity-log counts without storing raw prompts or session transcript content.
  - Risk/Migration: none.
