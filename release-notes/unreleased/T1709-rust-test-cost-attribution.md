---
task: T1709
pr: pending
category: Changed
release_note_required: true
---

- T1709 — Rust CI now reports slow serial test-output windows with named tests or bounded families, making later optimization choices attributable without changing validation coverage.
  - Technical: The existing Rust Tests suite still runs exactly once, serially, on stable Rust; buffered and interrupted measurements remain explicitly unavailable or incomplete. Linux dependency setup preserves APT sandbox access to its owned public-metadata scratch and reports redacted failure details.
  - Risk/Migration: Diagnostic timings include output/dispatch overhead and are not native per-test durations or a claimed speedup. No installation or local-profile change is required.
