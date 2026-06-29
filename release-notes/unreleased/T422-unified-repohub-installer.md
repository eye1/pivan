---
task: T422
pr: pending
category: Changed
release_note_required: true
---
- T422 — Changed the macOS install handoff to a one-step `Install RepoHub.pkg` flow that installs RepoHub GUI and runs safe prerequisite setup in the same installer session.
  - Technical: added `scripts/package-unified-installer-pkg.sh` for the unified PKG while retaining the lower-level prerequisite PKG as a support artifact.
  - Risk/Migration: authentication and secrets remain operator-owned; run `gh auth login` and Pi `/login` or model setup interactively after installation when readiness checks request it.
