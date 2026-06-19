---
task: T321
pr: pending
category: Changed
release_note_required: true
---

- T321 — Reduced unnecessary CI load by letting docs-only and release-note-only pushes skip the heavy RepoHub GUI CI jobs while preserving full CI for source, workflow, dependency, script, config, and mixed changes.
  - Technical: adds a fail-closed changed-file classifier and release-note fragment validation path to the CI workflow.
  - Risk/Migration: ambiguous or unknown changed-file states still run full CI.
