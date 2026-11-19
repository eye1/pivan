---
task: T1801
pr: pending
category: Changed
release_note_required: true
---

- T1801 — Routine push CI runs each hosted Vitest shard with two workers instead of Vitest's one-worker default on two-vCPU runners.
  - Technical: Only the three hosted `npm test -- --shard=N/3` commands gain `--maxWorkers=2`; local final and nightly commands keep their defaults. The reviewed workflow version is bound for CI history.
  - Risk/Migration: none; the complete frontend population still runs in the same three shards.
