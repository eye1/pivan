---
task: T1009
pr: pending
category: Changed
release_note_required: true
---

- T1009 — Local and hosted CI now skip unrelated suites for the Rust backend guardrail pair, frontend coverage-report helper, and worktree compatibility wrapper.
  - Technical: Four exact-path ownership exceptions retain domain-specific tests; unknown scripts and CI controls still select conservative validation. Wrapper safety tests run in portable harness CI and coverage-report fixtures use stubbed Vitest without enabling normal coverage.
  - Risk/Migration: none.
