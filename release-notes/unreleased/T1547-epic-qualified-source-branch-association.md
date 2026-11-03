---
task: T1547
pr: pending
category: Fixed
release_note_required: true
---

- T1547 — New default source branches include the epic ID so tasks with the same number in different epics do not collide. Repeat setup preserves existing custom/legacy source identities rather than creating a second branch.
  - Retention now prefers a unique exact task/repository branch association over incidental short-ID hints, recognizes complete epic/task fallback pairs, and retains genuinely ambiguous or competing ownership.
  - Risk/Migration: no automatic branch renames, task-history changes or cleanup. Existing age, ownership and exact-SHA safeguards remain; compatible app/runtime adoption is separate.
