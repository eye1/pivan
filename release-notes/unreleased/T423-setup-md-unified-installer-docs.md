---
task: T423
pr: pending
category: Changed
release_note_required: true
---

- T423 — Moved the canonical setup guide into the RepoHub source repo and updated setup/release handoff docs around the unified `Install RepoHub.pkg` installer.
  - Technical: adds repo-local `SETUP.md`, routes the release helper body/publish flow to `Install.RepoHub_<version>_<arch>.pkg`, and leaves DMG/prerequisite PKG artifacts as maintainer/support paths.
  - Risk/Migration: normal operators should follow the unified installer flow and use readiness/App Settings for auth, model, and workspace rechecks after install.
