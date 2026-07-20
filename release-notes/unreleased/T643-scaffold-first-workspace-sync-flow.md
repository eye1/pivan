---
task: T643
pr: pending
category: Changed
release_note_required: true
---

- T643 — Clarified the scaffold-owned workspace development flow so Pivan source scaffold changes happen before selected-workspace alignment PRs.
  - Technical: Adds source-first/workspace-second guidance to the repo-local agent workflow and quickstart docs.
  - Risk/Migration: No install action is required for this docs-only workflow guidance; future scaffold/runtime changes should state whether a local rebuild or released installer is needed.
