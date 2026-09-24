---
task: T1029
pr: pending
category: Fixed
release_note_required: true
---

- T1029 — Local Check and strict validation now accept retained locks on Blocked tasks awaiting operator input, without asking operators to remove the lock or repair task state.
  - Technical: Only `needs-operator` in existing active lanes gains acceptance; malformed locks, other Blocked outcomes, schema and terminal guards remain strict.
  - Risk/Migration: No task migration. Installed Check receives the fix through a later Pivan installer upgrade.
