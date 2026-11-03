---
task: T1440
pr: pending
category: Fixed
release_note_required: true
---

- T1440 — Pi-handled prompts no longer leave the composer optimistically Running; cancellation, early tool identities and complete queue counts retain Pi's authoritative facts.
  - Technical: Completed tool rows prefer Pi-measured execution duration, with explicitly identified observed timing for older or unavailable measurements. Live execution timers, parallel wall-clock totals and cost accounting are unchanged.
  - Risk/Migration: Additive compatibility with older responses and saved sessions; no transcript rewrite or runtime upgrade.
