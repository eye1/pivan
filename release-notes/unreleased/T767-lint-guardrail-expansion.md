---
task: T767
pr: pending
category: Internal
release_note_required: true
---
- T767 — Expanded CI lint guardrails for frontend maintainability/security and Rust command-safety regressions.
  - Technical: Adds `eslint-plugin-sonarjs` with low-noise SonarJS maintainability/security rules, evidence-based ESLint complexity/file-size thresholds, production DOM/eval-style restrictions, and Clippy denies for suspicious command arguments and wildcard imports.
  - Risk/Migration: contributor-only CI/lint enforcement; runtime behavior is unchanged.
