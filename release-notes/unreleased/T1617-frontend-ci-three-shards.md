---
task: T1617
pr: pending
category: Changed
release_note_required: true
---

- T1617 — Frontend CI now distributes the complete Vitest suite across three standard Linux runners to shorten frontend feedback without dropping tests.
  - Technical: Required CI checks all three shard results; historical two-shard records remain source-qualified. Local and nightly full-suite commands are unchanged.
  - Risk/Migration: One additional runner duplicates setup work; complete CI may remain limited by Rust or queue time. Installed historical observers require compatible adoption separately.
