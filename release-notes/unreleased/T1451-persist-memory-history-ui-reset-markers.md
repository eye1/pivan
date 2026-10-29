---
task: T1451
pr: pending
category: Added
release_note_required: true
---

- T1451 — Memory charts retain their rolling 24-hour history across UI reloads within the same app process, with dashed vertical lines showing reload times.
  - Technical: Bounded native-memory samples and reload markers reuse existing collection and About counting; restored points never trigger automatic resets.
  - Risk/Migration: Full app quit/relaunch still starts empty. No sample history is saved to disk; gaps remain unmeasured and older markers may expire or be capped.
