---
task: T655
pr: pending
category: Changed
release_note_required: true
---

- T655 — Strengthened the local full CI and PR handoff workflow so normal source tasks catch routine push-CI failures locally and publish the reviewed branch once before opening the PR.
  - Technical: adds deterministic JavaScript formatting, Node/build/test, knip, release-note, and portable harness parity gates to `npm run ci:local-full` before expensive Rust/coverage/app-build checks.
  - Risk/Migration: contributors should run the stricter local full profile for build-impacting changes; every post-push content change still requires normal feature CI.
