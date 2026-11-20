---
task: T0228
pr: pending
category: Changed
release_note_required: true
---

- T0228 — Saved repository CI setup now requires the compact v2 format.
  - Risk/Migration: Migrate every workspace's v1 catalog using a dual-reader runtime before adopting this version. To downgrade to a v1-only runtime, use a dual-reader runtime and restore v1 catalogs first.
