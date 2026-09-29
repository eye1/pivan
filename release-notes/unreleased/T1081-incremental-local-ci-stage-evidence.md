---
task: T1081
pr: pending
category: Changed
release_note_required: true
---

- T1081 — Repeated task-scoped local validation can reuse verified lint, frontend build and dead-code results while every test suite still runs fresh.
  - Technical: Content/tool/environment fingerprints, artifact checks and complete current-run manifests conservatively invalidate changed or unproven inputs, including incoming-main changes. Use `npm run ci:local-full -- --force-fresh` to execute every selected stage.
  - Risk/Migration: Unsupported configurations remain fresh; no native validation authority, hosted checks or installed-runtime behavior changes.
