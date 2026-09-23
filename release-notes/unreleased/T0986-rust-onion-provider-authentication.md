---
task: T0986
pr: pending
category: Internal
release_note_required: true
---

- T0986 — Separate provider authentication coordination from native Pi processes and GUI delivery, with fixture-only lifecycle and credential-boundary regression coverage.
  - Technical: Framework-free auth capabilities preserve prompt correlation, cancellation, result mapping and Pi-owned credential handling.
  - Risk/Migration: No authentication method, credential migration or operator setup change.
