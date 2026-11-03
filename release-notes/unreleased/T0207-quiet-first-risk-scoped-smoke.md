---
task: T0207
pr: pending
category: Changed
release_note_required: true
---

- T0207 — Smoke guidance now prefers supported quiet programmatic checks when they prove the changed behavior, avoiding presentation requests based only on optional hidden or zero-frame telemetry.
  - Technical: Review incoming impact and source-qualified retained evidence before repeating live scenarios; diagnose actual failed invariants and retain required live/native evidence and permission gates.
  - Risk/Migration: Documentation only; no launcher, permissions, installed-app or smoke-capability changes.
