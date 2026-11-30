---
task: T1886
pr: pending
category: Removed
release_note_required: true
---

- T1886 — Removed the unused paid image-generation tool from Pivan AI sessions. Ordinary sessions, saved sessions and the bundled Pi 1.7.0 runtime are unchanged.
  - Technical: Reverts the T1885 `generate_image` Pi extension, its native startup/materialization path, image-specific guard entries, tests, docs and Knip enrollment; keeps the session catalog, tool-boundary guard and Pi 1.7.0 pins intact.
  - Risk/Migration: none for saved sessions or settings. Any image file already saved by a past `generate_image` call stays where it was; nothing is deleted.
