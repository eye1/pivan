---
task: T1287
pr: pending
category: Internal
release_note_required: true
---

- T1287 — Portable harness checks distribute independent local-CI regression methods across the existing eight workers instead of scheduling whole nested modules as single tests.
  - Technical: Retains every original unittest case, disposable fixture, subtest and standalone command; checks complete enrollment and failure/cleanup behavior without changing production CI requirements.
  - Risk/Migration: none; existing opt-in and platform skip conditions are unchanged.
