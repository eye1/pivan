---
task: T1348
pr: pending
category: Fixed
release_note_required: true
---

- T1348 — Equivalent TypeScript syntax now obeys the same architectural lint boundaries: inline type-only re-exports are accepted for permitted outer adapters, and asserted React effect callbacks cannot hide user-intent dispatches.
  - Technical: Real-config regression controls retain mixed/value, inward-layer, private-import, hook-provenance and deferred-handler restrictions.
  - Risk/Migration: Development-time enforcement only; no application behavior change or migration.
