---
task: T673
pr: 552
category: Removed
release_note_required: true
---
- T673 — Removed the GitHub repo, Latest release, Overview doc, and Workspace folder buttons from the About dialog Links section. Release notes remain available from the About dialog.
  - Technical: Removed unused `openUrl` import and URL constants from `AboutDialog`; updated focused tests to verify removed-button absence and preserved Release notes behavior.
  - Risk/Migration: none.
