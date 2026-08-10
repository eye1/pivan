---
task: T734
pr: pending
category: Changed
release_note_required: true
---
- T734 — Added a reusable PR screenshot asset retention helper and documented the 30-day cleanup policy for committed `.github/pr-assets` review evidence.
  - Technical: The helper classifies tracked PR assets by each file's last Git commit date, dry-runs by default, requires `--execute` for deletion, and prunes empty asset directories safely.
  - Risk/Migration: Old PR screenshot links may stop resolving after the retention cleanup removes aged assets; current review evidence remains preserved until it ages out.
