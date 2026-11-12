---
task: T1726
pr: 997
category: Changed
release_note_required: true
---

- T1726 / PR #997 — Routine hosted harness CI now runs the complete portable suite on one standard Linux runner, reducing duplicate runner allocation while retaining auxiliary checks and Required CI failure protection.
  - Technical: Worker concurrency selected from hosted comparisons; no tests are removed or cached.
  - Risk/Migration: Complete feedback may take longer than the former parallel two-runner path.
