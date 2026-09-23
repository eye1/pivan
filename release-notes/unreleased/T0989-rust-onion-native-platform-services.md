---
task: T0989
pr: pending
category: Internal
release_note_required: true
---

- T0989 — Make native memory diagnostic and bounded Pi-child cleanup decisions independently testable while preserving existing platform behavior.
  - Technical: Separate pure process classification and measurement validation from native probes/signals; document outer-only screenshot, instance, restart, logging, asset and bridge ownership with regression coverage.
  - Risk/Migration: No data migration, expanded cleanup authority, new restart behavior or public API change.
