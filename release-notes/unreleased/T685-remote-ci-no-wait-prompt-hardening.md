---
task: T685
pr: pending
category: Changed
release_note_required: true
---
- T685 — Hardened Kanban task-run prompt and bundled task workflow guidance so agents stop waiting or repeatedly polling for registered asynchronous remote CI while preserving failed-check, review, protection, validation, and safety gates.
  - Technical: Prompt tests now pin bounded one-shot PR/check metadata guidance and the no-wait remote-CI exception.
  - Risk/Migration: Existing installed builds need a rebuilt/reinstalled app or workspace scaffold alignment before the packaged prompt/skill wording changes are visible.
