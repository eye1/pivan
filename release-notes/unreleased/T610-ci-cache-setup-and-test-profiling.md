---
task: T610
pr: pending
category: Changed
release_note_required: true
---
- T610 — Split routine push CI's uninstrumented Vitest check into two shards so source-impacting PR feedback can finish closer to the Rust critical path without dropping frontend test coverage.
  - Technical: preserves Linux-only, non-coverage push CI while running `npm test -- --shard=1/2` and `npm test -- --shard=2/2` as separate matrix jobs.
  - Risk/Migration: none.
