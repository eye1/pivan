---
task: T690
pr: pending
category: Fixed
release_note_required: true
---
- T690 — Made the local-full validation profile deterministic when launched from GUI Pi sessions by isolating test stages from ambient Pivan root environment variables.
  - Technical: Frontend, portable harness, Rust test, and Rust coverage stages now run without inherited Pivan root overrides while dedicated fixture override tests remain covered.
  - Risk/Migration: none.
