---
task: T1003
pr: pending
category: Internal
release_note_required: true
---

- T1003 — Complete frontend ownership and composition documentation while preserving existing app behavior.
  - Technical: Remove temporary dependency allowances and exhausted parser/type facades; check retained modules, shared/native boundaries and runtime import cycles. Add a connected whole-app regression story. Keep all frontend test suites included in TypeScript checks on case-sensitive and case-insensitive filesystems, correcting a missed test import from the retired facade.
  - Risk/Migration: No data migration, native command or preference-format change.
