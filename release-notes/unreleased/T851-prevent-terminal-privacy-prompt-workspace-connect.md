---
task: T851
pr: pending
category: Fixed
release_note_required: true
---
- T851 — Prevented first-run workspace connection from evaluating login-shell profile code during automatic readiness checks, avoiding hidden Terminal-named macOS privacy prompts while preserving setup diagnostics.
  - Technical: automatic prerequisite and Pi readiness probes now use an inherited/known-directory PATH instead of querying the login shell.
  - Risk/Migration: operators with custom shell-only tool paths may need to expose tools in standard Homebrew, nvm, or user-local locations, or run explicit retry/setup guidance after startup.
