---
task: T1801
pr: pending
category: Changed
release_note_required: true
---

- T1801 — Routine push CI runs each hosted Vitest shard with two workers instead of Vitest's one-worker default on two-vCPU runners.
  - Technical: Only the three hosted `npm test -- --shard=N/3` commands gain `--maxWorkers=2`; local final and nightly commands keep their defaults. The reviewed workflow version is bound for CI history.
  - The two hosted portable harness batches run two workers each on the same runner size, with the same selections and unchanged local and nightly commands.
  - Risk/Migration: none; the complete frontend and harness populations still run in their existing shards and batches.
