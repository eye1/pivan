---
task: T1542
pr: pending
category: Changed
release_note_required: true
---

- T1542 — Managed development smoke now reuses the verified task source worktree's Cargo output instead of creating a second full compiler tree in scratch.
  - Technical: Cargo still validates current inputs; supported build/run commands refuse competing same-checkout writers while smoke retains isolated runtime data, ports and evidence.
  - Risk/Migration: Existing scratch targets and receipts are preserved without migration or cleanup. Matching source/runtime adoption is separate; flags, profiles and per-instance configuration may still require legitimate recompilation.
