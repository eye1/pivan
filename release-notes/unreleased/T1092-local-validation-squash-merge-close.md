---
task: T1092
pr: pending
category: Fixed
release_note_required: true
---

- T1092 — Fixed local validation delivery checks so task finalization can recognize clean, validated feature heads after an ordinary squash-merged PR when authoritative merged-PR metadata proves the validated head was delivered.
  - Technical: The terminal verifier now passes merged PR head/base/merge metadata into local validation source inspection while retaining dirty, stale, unmerged and mismatched proof failures.
  - Risk/Migration: Existing installed Pivan runtimes need normal app/harness adoption before already-running sessions receive the repair.
