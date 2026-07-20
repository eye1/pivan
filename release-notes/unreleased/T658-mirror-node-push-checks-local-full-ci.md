---
task: T658
pr: pending
category: Changed
release_note_required: true
---
- T658 — `npm run ci:local-full` now runs Node push checks (cacheless Prettier, ESLint, TypeScript build, knip dead-code detection) before expensive Rust stages, matching the GitHub push CI gate so formatting/lint/build failures surface locally before PR handoff. Added `npm run format:js:ci` for targeted cacheless JS/TS/CSS/MD formatting preflight.
  - Technical: new `format:js:ci` package script mirrors `format:js` without `--cache`; `scripts/local-full-ci.sh` runs it plus `lint`, `build`, and `npx knip --production` after `npm ci` and version check.
  - Risk/Migration: none. Standard developer `format:js` still uses cache as before. Agents running `npm run ci:local-full` should now see faster format/lint/build/kniperrors before the expensive Rust/coverage stages.
