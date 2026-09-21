---
task: T0965
pr: pending
category: Changed
release_note_required: true
---

- T0965 — Shortened the README and agent quickstart into focused entry guides with links to authoritative setup, execution, safety, and diagnostics instructions.
  - Technical: Retired an obsolete PR draft and historical performance audit; preserved current tracing/backpressure guidance and clarified that file search rejects stale results without cancelling running backend work.
  - Risk/Migration: Documentation only; no app behavior, policy, install, or workspace migration change.
