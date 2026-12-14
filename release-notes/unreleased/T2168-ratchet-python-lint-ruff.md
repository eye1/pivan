---
task: T2168
category: Changed
release_note_required: true
---

- T2168 — CI now catches new Python correctness issues and makes sure the list of existing exceptions only shrinks.
  - Risk/Migration: Install the pinned Ruff dependency in your development Python environment before running final local CI.
