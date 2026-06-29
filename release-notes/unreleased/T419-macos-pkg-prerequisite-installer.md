---
task: T419
pr: pending
category: Added
release_note_required: true
---
- T419 — Added a macOS `RepoHub Prerequisites.pkg` setup artifact path for installing or launching setup for Git, GitHub CLI, Node/npm, Python 3, and Pi before RepoHub startup checks run.
  - Technical: the release packaging flow can build the prerequisite PKG directly or include it in the verified DMG root as `RepoHub Prerequisites.pkg`.
  - Risk/Migration: authentication and secrets remain operator-owned; run `gh auth login` and Pi `/login` or model setup interactively after installation when readiness checks request it.
