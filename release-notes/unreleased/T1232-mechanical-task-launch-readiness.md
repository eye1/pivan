---
task: T1232
pr: pending
category: Changed
release_note_required: true
---

- T1232 — Explicit task repair can start with missing optional packet artifacts or stale generated progress; launch readiness no longer certifies packet quality.
  - Technical: Shared verification binds the canonical directory identity, keeps consumed-file and supported-metadata safety, and leaves publication, consent, Stop/Pause and worker exclusion independent. Missing trace uses exclusive bookkeeping creation.
  - Risk/Migration: Matching app/runtime adoption is required. Historical content-digest handoffs remain retained but incompatible; no migration, automatic replay or installed update. Shared-guidance alignment remains separately deferred to T0187.
