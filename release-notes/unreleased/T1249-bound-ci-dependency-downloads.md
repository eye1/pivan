---
task: T1249
pr: pending
category: Fixed
release_note_required: true
---

- T1249 — Routine CI now bounds dependency downloads and job duration instead of spending hours on a stalled Ubuntu mirror.
  - Technical: Signed Ubuntu acquisition can recover once through official mirrors within a six-minute budget; static Rust checks no longer install native development packages. Toolchain setup and every push job have explicit deadlines.
  - Risk/Migration: No local installation changes; failed trust, package transactions and validation still fail closed.
