---
task: T308
pr: pending
category: Changed
release_note_required: true
---
- T308 — Added a verified release/local-beta DMG packaging helper that builds DMGs from the installed signed app, validates mounted-app signature/version, and prints canonical artifact/checksum handoff details.
  - Technical: local beta builds can use temporary prerelease versions such as `0.1.5-b01` without creating tags, GitHub releases, uploads, or persisted version-file changes.
  - Risk/Migration: public no-warning distribution still requires Developer ID Application signing and Apple notarization.
