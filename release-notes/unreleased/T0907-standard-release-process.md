---
task: T0907
pr: pending
category: Changed
release_note_required: true
---

- T0907 — Standardized routine releases into four steps: exact-main green GitHub Actions CI, version/notes PR with a second green-main gate, build/sign/package, then verify/publish.
  - Technical: Requires the existing Codexa Pivan app certificate inside an unsigned, non-notarized PKG. Remote CI replaces routine release-local CI suites; production build and artifact checks remain mandatory.
  - Risk/Migration: Release work never launches, closes, restarts or installs the local app, or opens its installer automatically. Missing/failed CI or app-signing identity stops the release. This documentation-only change requires no install and does not alter ordinary implementation validation.
