---
task: T2012
category: Internal
release_note_required: true
---

- T2012 — The source tree separates shipped installer files from repo automation and frontend checks. The installer and its public URL are unchanged.
  - Risk/Migration: Maintainers now run `scripts/package-release-dmg.sh` to build a support DMG.
