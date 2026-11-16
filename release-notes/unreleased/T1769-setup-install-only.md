---
task: T1769
pr: pending
category: Changed
release_note_required: true
---

- T1769 — `SETUP.md` is now a short install guide: Homebrew is the only prerequisite, and Pivan installs from Terminal with four commands, which avoids the macOS block on the unsigned installer. Installer internals moved to the new `docs/installer.md`; contributor setup moved to `docs/development-testing.md`.
  - Technical: documentation only. Old `SETUP.md#gui-contributor-setup` and `#normal-operator-setup` links still land on the page through compatibility anchors.
  - Risk/Migration: none.
