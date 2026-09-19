---
task: T0948
pr: pending
category: Changed
release_note_required: true
---

- T0948 — Routine releases no longer wait for hosted CI or ask an extra task-close question when the active run already authorizes completion. Hosted checks remain task-linked asynchronous hygiene; source provenance, checked merges, signing, artifact verification and explicit safety gates remain required.
  - Risk/Migration: No release or installation is triggered by this policy change. The running app remains untouched; explicit human gates and known failures still stop execution.
