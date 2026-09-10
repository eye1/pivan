---
task: T0171
pr: pending
category: Fixed
release_note_required: true
---

- T0171 — Task CLI preflight now rejects invalid inputs before dependency preparation or confusing tracebacks.
  - Development preparation honors selected managed Python and validates/canonicalizes explicit primary repository roots while retaining contributor Python support and primary-checkout warnings.
  - Checklist verification explains directory, missing/unreadable file, and invalid UTF-8 inputs without changing file-only verification or schema rules.
  - Risk/Migration: pass an absolute existing repository root, not a bare repository name, for `PIVAN_PRIMARY_REPO_PATH`; explicit `PIVAN_HARNESS_PYTHON` selections require a usable absolute Python 3.12.x executable.
