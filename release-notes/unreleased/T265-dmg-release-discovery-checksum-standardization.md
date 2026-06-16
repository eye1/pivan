---
task: T265
pr: pending
category: Changed
release_note_required: true
---
- T265 — Made RepoHub GUI release downloads discoverable from normal operator docs and the About dialog, with a standard latest-release link, DMG filename convention, checksum verification guidance, and release-publication runbook steps.
  - Technical: standardizes uploaded DMG assets as `RepoHub.GUI_<version>_aarch64.dmg` and records `sha256` in the GitHub release body while preserving operator gates for tags, release publication, notarization, and broad distribution.
  - Risk/Migration: existing releases remain usable; future releases should include the standardized checksum/download block.
