---
task: T1120
pr: pending
category: Changed
release_note_required: true
---

- T1120 — Complete portable harness validation now uses two bounded workers and reports slow tests and individual script-regression module costs without reducing regression enrollment.
  - Technical: Pinned pytest-xdist/execnet, explicit serial control (`PIVAN_HARNESS_WORKERS=1`), local worker cap4, early prerequisite checks and no hidden worker retries. Linux push and macOS nightly retain the same complete suite; coverage statistics remain nightly-only.
  - Risk/Migration: Source delivery does not update installed Python. Adopt the new pinned runtime through a separately authorized installer upgrade, or use explicit serial/checkout-local pinned Python. Parallel fail-fast preserves nonzero status and may finish already-running work; concurrent builds require separate checkouts.
