---
task: T493
pr: null
category: Fixed
release_note_required: true
---
- T493 — Fixed unified installer prerequisite setup so Pi npm bootstrap failures are deferred with bounded diagnostics instead of failing the whole macOS package install after the app payload is copied.
  - Technical: Pi npm setup now prefers the discovered npm binary's sibling Node on PATH, logs exit status plus bounded stdout/stderr, and records manual Terminal recovery guidance.
  - Also fixed Pi readiness copy actions for model/login remediation to copy terminal-safe `pi` commands while keeping slash-command/manual configuration steps in explanatory text.
  - Risk/Migration: failed Pi setup may require the operator to run `pi`, `/login`, or `/model` manually after install; the app install itself should complete.
