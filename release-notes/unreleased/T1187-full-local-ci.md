---
task: T1187
pr: pending
category: Changed
release_note_required: true
---

- T1187 — Reduce full local CI waiting time without removing test scenarios or required checks.
  - Documentation: Keep operational CI guidance concise; retain detailed benchmark evidence in the task and PR rather than maintained repository docs.
  - Technical: Retain Vitest's built-in timing/order metadata across npm ci in an ignored checkout-local cache and distribute independent local-CI contract modules across the existing eight pytest workers with work-stealing scheduling. Keep local, Linux push and macOS nightly enrollment aligned; every test still executes.
  - Risk/Migration: Source-checkout test configuration only; no installed-app update, cached-pass reuse or shared build target. Test-cache metadata is owned by each worktree; default workers, file isolation and CLI overrides remain supported.
