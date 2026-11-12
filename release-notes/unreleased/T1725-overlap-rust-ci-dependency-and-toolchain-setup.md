---
task: T1725
pr: 998
category: Changed
release_note_required: true
---

- T1725 / PR #998 — Routine Linux Rust jobs now overlap native dependency provisioning with existing Rust toolchain and cache setup, while requiring both setup paths to succeed before compilation or tests.
  - Technical: Format/backend guardrails remain outside package provisioning; the existing signed-source package safeguards and Rust cache contract are unchanged.
  - Risk/Migration: Invocation-local coordination is bounded and fails closed; no persistent service or cache-policy change.
