---
task: T1290
pr: pending
category: Fixed
release_note_required: true
---

- T1290 — Make restart handoff and recurring CI regression checks more reliable without longer waits or reduced coverage.
  - Technical: Preserve the original restart parent identity through reparenting; coordinate fixture admission and child exit explicitly. Replay frozen CI incidents with an exact offline provider and a shorter, diagnostic process-group deadline. Keep watcher revocation checks distinct from retained catalog topology.
  - Risk/Migration: No migration or automatic app restart; the runtime fix takes effect with a separately authorized release/install.
