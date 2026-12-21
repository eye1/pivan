---
task: T2376
category: Changed
release_note_required: true
---

- T2376 — Guided Create checks the available test setup and permissions before requiring a live-model test.
  - Technical: the guided-create prompt asks for a supported recipe route and separate approval for the real run and shared app state; fixture-only intake is unchanged.
  - Risk/Migration: none; prompt text only, credential-by-reference protections unchanged.
