---
task: T0228
pr: pending
category: Changed
release_note_required: true
---

- T0228 — Saved repository CI setup can use compact records without changing trusted check decisions.
  - Technical: Schema v2 retains repository, base, hosted CI, checks and origin; strict v1 records remain readable.
  - Risk/Migration: Install a compatible runtime before converting catalogs to v2. Restore v1 catalogs before downgrading to a v1-only runtime; conversion is not automatic.
