---
task: T313
pr: pending
category: Fixed
release_note_required: true
---

- T313 — Native RepoHub git sync now automatically regenerates safe generated-summary conflicts before surfacing a sync failure.
  - Technical: deterministic resolver is limited to `README.md`, `epics/*/INDEX.md`, and status-only `epics/*/epic.md`; unsafe task/source/content conflicts still stop with details.
  - Risk/Migration: none.
