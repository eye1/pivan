---
task: T1083
pr: pending
category: Changed
release_note_required: true
---

- T1083 — Routine Pivan CI now runs only for branch pushes, avoiding redundant release-tag CI runs after a release SHA has already passed the normal branch/main gates.
  - Technical: `.github/workflows/ci.yaml` uses an explicit branch push filter and a focused workflow-trigger contract test covers `main`, feature branch and release tag refs.
  - Risk/Migration: Existing feature branch and `main` push CI behavior is preserved; future release tags no longer schedule routine CI.
