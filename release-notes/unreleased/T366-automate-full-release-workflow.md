---
task: T366
pr: pending
category: Changed
release_note_required: true
---
- T366 — Added a full-release helper to automate release metadata cuts, release-note promotion, release-body generation, and explicitly gated GitHub release publication.
  - Technical: `scripts/release_full.py` provides dry-run/self-test paths, `cut`, `release-body`, and `publish` subcommands, while keeping PR/CI and publication gates explicit.
  - Risk/Migration: release publication still requires `--execute`; notarization and Developer ID signing remain separate operator-controlled gates.
