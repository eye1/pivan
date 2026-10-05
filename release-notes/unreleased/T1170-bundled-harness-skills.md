---
task: T1170
pr: pending
category: Changed
release_note_required: true
---

- T1170 — Pivan now owns and natively advertises its built-in harness skills, eliminating competing scaffold skill copies while preserving optional workspace skills and additive plugins.
  - Technical: Readable content-addressed generations select bundled names ahead of stale copies; skill/helper read tracking retains actual paths, and bundled Markdown previews are read-only.
  - Risk/Migration: Existing workspace copies and custom bytes are preserved. Keep old paths until installed-runtime compatibility and running-session needs are verified; retirement requires a reviewed reversible workspace PR. Normal operator delivery requires a later approved installer/reinstall.
