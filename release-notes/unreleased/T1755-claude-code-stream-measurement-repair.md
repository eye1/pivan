---
task: T1755
pr: pending
category: Fixed
release_note_required: true
---

- T1755 — Output speed no longer counts local processing time between Claude Code events received together as streaming time. Buffered single-receipt output stays unavailable; genuine incremental delivery remains measurable, with independently observed Model stream timing preserved.
  - Technical: Native JSONL records share the receipt timestamp of their underlying read. No rate cap, padded interval, provider-wide disablement or dependency change.
  - Risk/Migration: Prospective delivery estimates only, not provider-generation benchmarks or reconstruction of earlier sessions. No settings or history migration.
