---
task: T1527
pr: pending
category: Fixed
release_note_required: true
---

- T1527 — Resume now recovers trustworthy saved timing coverage, while the timing donut shows uncovered retained Total as Unknown instead of suggesting lost history was measured zero.
  - Technical: Lightweight, identity-validated numeric checkpoints preserve exclusive phases without reconstructing offline gaps, unfinished Idle or transcript history. Unknown is a remainder, not measured active work.
  - Risk/Migration: No historical migration; legacy sessions show unavailable known coverage and an Unknown remainder. Process termination recovers only the last completed checkpoint. Source delivery requires a later compatible app release/install to reach the operator app.
