---
task: T0902
pr: pending
category: Changed
release_note_required: true
---

- T0902 — Pivan and Pi shell commands prefer managed Git/gh and reject unsupported versions, with compatible installed fallback and repair diagnostics.
  - Technical: Git 2.55.0 and gh 2.98.0 minimums share one policy across native operations, installer checks and packaged child helpers. Only Git/gh command selection changes.
  - Risk/Migration: Run the released installer or explicit prerequisite repair to provision Homebrew-backed entrypoints. Homebrew sources remain shared; startup never upgrades tools. Git configuration, credentials and global shell profiles remain operator-owned.
