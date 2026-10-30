---
task: T1462
pr: pending
category: Changed
release_note_required: true
---

- T1462 — Nightly macOS validation now assembles the production app without generating a raw DMG, while local final validation adds app-only assembly for native, bundle-resource and production configuration risks even in narrow profiles.
  - Technical: Coverage suites, cheap domain-only checks, conservative unknown-path handling and packaging fixtures remain; resource renames/deletions cannot hide behind neutral documentation paths.
  - Risk/Migration: No install or artifact-policy change. Standard PKG and support DMG workflows remain separate; unsigned app assembly does not verify app behavior or signed release packages.
