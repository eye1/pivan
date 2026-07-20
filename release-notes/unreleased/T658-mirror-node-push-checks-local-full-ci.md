---
task: T658
pr: pending
category: Changed
release_note_required: true
---

- T658 — `npm run ci:local-full` now runs Node push checks before expensive Rust stages, matching the GitHub push CI gate so formatting/lint/build failures surface locally before PR handoff.
  - Technical: the local full profile now runs cacheless `format:js`, `lint`, `build`, and `npx knip --production` after `npm ci` and version check.
  - Risk/Migration: none. Agents running `npm run ci:local-full` should now see faster format/lint/build/knip errors before the expensive Rust/coverage stages.
