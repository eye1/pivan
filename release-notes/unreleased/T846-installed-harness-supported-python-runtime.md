---
task: T846
pr: pending
category: Fixed
release_note_required: true
---
- T846 — Fixed the installed `pivan-harness` launcher so it selects Python 3.9+ and reports actionable remediation instead of running old system Python.
  - Technical: Nested harness helpers reuse the selected interpreter through `PIVAN_HARNESS_PYTHON`.
  - Risk/Migration: Operators with only old Command Line Tools Python must install or upgrade Python, for example with Homebrew.
