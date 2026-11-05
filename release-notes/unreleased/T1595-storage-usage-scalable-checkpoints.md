---
task: T1595
pr: pending
category: Fixed
release_note_required: true
---

- T1595 — Large supported storage inventories can now save and reload reusable measurements instead of repeatedly falling back to memory-only persistence.
  - Technical: A count-bounded binary checkpoint preserves directory and shared-file observations, attribution, original sample times and lifecycle state, with cancellation and previous-slot recovery intact.
  - Risk/Migration: Old-format derived caches rebuild once; no measured files, admission limits or scan semantics change. Unsupported or corrupt data still fails safely with independent persistence diagnostics.
