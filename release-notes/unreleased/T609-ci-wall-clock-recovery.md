---
task: T609
pr: pending
category: Changed
release_note_required: true
---
- T609 — Reduced routine source-impacting PR CI wall-clock by splitting Linux Rust validation into parallel format/guardrail, clippy, build, and test jobs while keeping push CI non-coverage and Linux-only.
  - Technical: preserves path classification, frontend checks, harness tooling, local full-profile, and nightly macOS validation contracts.
  - Risk/Migration: CI uses more parallel Linux runner jobs to recover feedback latency; no operator migration required.
